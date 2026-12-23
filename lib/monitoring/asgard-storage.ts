import type { AsgardStorageConfig, AsgardStorageSettings } from "../config/asgard-storage.ts";
import type { Host, Metric, VirtualMachine } from "./contracts.ts";

export const asgardPoolName = "local-lvm";
export type AsgardCapacity = NonNullable<Host["asgardEffectiveStorage"]>;
export const storageName = (name: string) => name === "local" ? "Disco do host" : name === "muninn-pbs" ? "Backups" : name === asgardPoolName ? "Alocação física do LVM" : name;
export const operationalVm = (vm: VirtualMachine) => !vm.name.startsWith("tpl") && !vm.diskInventory?.template;

function usable(metric: Metric | undefined, now: number): metric is Metric & { value: number; observedAt: string } {
  return !!metric && metric.value !== null && Number.isFinite(metric.value) && metric.value >= 0 && !!metric.observedAt && ["fresh", "stale"].includes(metric.quality) && Date.parse(metric.observedAt) <= now;
}
function fresh(metric: Metric, now: number) {
  return metric.quality === "fresh" && !!metric.validUntil && Date.parse(metric.validUntil) > now;
}
function combined(values: Metric[], value: number, unit: Metric["unit"], now: number): Metric {
  return { value, unit, quality: values.every(metric => fresh(metric, now)) ? "fresh" : "stale", observedAt: values.map(metric => metric.observedAt!).sort()[0], sampleObservedAt: values.map(metric => metric.sampleObservedAt ?? metric.observedAt!).sort().at(-1), validUntil: values.every(metric => metric.validUntil) ? values.map(metric => metric.validUntil!).sort()[0] : null };
}
function capacity(total: Metric | undefined, used: Metric[], covered: { included: number; excluded: number; missing: number; complete: boolean; estimated?: boolean }, now: number): AsgardCapacity {
  const validTotal = usable(total, now) && total.unit === "bytes" && total.value > 0;
  const usedBytes = used.length ? combined(used, used.reduce((sum, metric) => sum + metric.value!, 0), "bytes", now) : covered.complete && validTotal ? combined([total], 0, "bytes", now) : undefined;
  return { ...covered, complete: covered.complete && validTotal && fresh(total, now) && !!usedBytes && fresh(usedBytes, now),
    totalBytes: validTotal ? total : undefined, usedBytes,
    usagePercent: validTotal && usedBytes ? combined([usedBytes, total], 100 * usedBytes.value! / total.value, "percent", now) : undefined };
}
export function localFilesystem(volume: Host["filesystems"][number]) {
  return volume.name.startsWith("/") && !/^\/(?:proc|sys|dev|run)(?:\/|$)/.test(volume.name) && !/\/overlay2\/.*\/merged(?:\/|$)/.test(volume.name) && (!volume.filesystemType || /^(ext[234]|xfs|vfat|fat|btrfs|zfs|f2fs|ntfs)$/i.test(volume.filesystemType));
}
export function defaultAsgardVolumes(host: Pick<Host, "filesystems">) {
  return host.filesystems.filter(volume => ["/", "/boot", "/boot/efi"].includes(volume.name) && localFilesystem(volume));
}
export function asgardAgentForVm(host: Host, hosts: Host[], vm: VirtualMachine): Pick<Host, "hostKey" | "filesystems"> | undefined {
  if (vm.linuxHostKey) {
    if (host.vms.filter(item => operationalVm(item) && item.linuxHostKey === vm.linuxHostKey).length !== 1) return undefined;
    return hosts.find(item => item.role === "linux" && item.hostKey === vm.linuxHostKey);
  }
  const candidates = host.asgardAgentStorageSources?.filter(item => item.vmKey === vm.vmKey) ?? [];
  return candidates.length === 1 ? candidates[0] : undefined;
}
export type AsgardAgentStorageSource = NonNullable<Host["asgardAgentStorageSources"]>[number];
export function asgardStorageCapacity(host: Host, hosts: Host[], settings: AsgardStorageSettings, now = Date.now(), trackedVolumes: AsgardStorageConfig["trackedVolumes"] = []) {
  const pools = host.storages.filter(storage => storage.name === asgardPoolName);
  const total = pools.length === 1 ? pools[0].metrics.diskTotalBytes : undefined;
  const vms = host.vms.filter(operationalVm), excluded = new Set(settings.excludedVmKeys), selections = new Map(settings.volumes.map(value => [value.vmKey, value.filesystemKeys]));
  const tracked = new Map(trackedVolumes.map(value => [value.vmKey, value.filesystemKeys]));
  let effectiveMissing = 0, effectiveIncluded = 0, effectiveExcluded = 0, confirmed = true;
  const effectiveValues: Metric[] = [];
  for (const vm of vms) {
    if (excluded.has(vm.vmKey)) { effectiveExcluded++; continue; }
    const agent = asgardAgentForVm(host, hosts, vm);
    if (!agent) { effectiveMissing++; continue; }
    if (!vm.linuxHostKey && !settings.poolConfirmed) confirmed = false;
    const inventory = vm.diskInventory;
    const knownPool = inventory?.complete && fresh(inventory.evidence, now) ? inventory.disks.some(disk => disk.pool === asgardPoolName) : undefined;
    if (knownPool === false) { effectiveExcluded++; continue; }
    const selection = selections.get(vm.vmKey);
    const selected = selection ? selection.map(key => agent.filesystems.find(volume => volume.key === key)) : defaultAsgardVolumes(agent);
    const poolVerified = knownPool && inventory!.disks.every(disk => disk.pool === asgardPoolName);
    if (!poolVerified && (!settings.poolConfirmed || knownPool && !selection)) confirmed = false;
    if (tracked.size > 0 && !tracked.has(vm.vmKey) && !selection && (!poolVerified || !vm.linuxHostKey)) confirmed = false;
    if (selection && selection.length > 1 && !settings.poolConfirmed) confirmed = false;
    // Mixed-pool guests need an explicit filesystem selection confirmed by the editor.
    if (knownPool && !poolVerified && !selection) { effectiveMissing++; continue; }
    if (!selection && (tracked.get(vm.vmKey)?.some(key => !selected.some(volume => volume?.key === key)) || agent.filesystems.some(volume => localFilesystem(volume) && !selected.some(item => item?.key === volume.key)))) confirmed = false;
    if (!selected.length || !selected.some(volume => volume?.name === "/") && !selection || selected.some(volume => !volume || !localFilesystem(volume))) { effectiveMissing++; continue; }
    const pairs = selected.map(volume => [volume!.metrics.diskUsedBytes, volume!.metrics.diskTotalBytes] as const);
    if (pairs.some(([used, size]) => !usable(used, now) || !usable(size, now) || used.unit !== "bytes" || size.unit !== "bytes" || size.value <= 0 || used.value > size.value)) { effectiveMissing++; continue; }
    // Equal capacity and used bytes across mounts may indicate a duplicate bind mount.
    if (new Set(pairs.map(([used, size]) => `${used!.value}:${size!.value}`)).size !== pairs.length) { effectiveMissing++; continue; }
    effectiveValues.push(...pairs.map(([used, size]) => combined([used!, size!], used!.value!, "bytes", now)));
    effectiveIncluded++;
  }
  const currentVmKeys = new Set(vms.map(vm => vm.vmKey));
  effectiveMissing += [...new Set([...tracked.keys(), ...selections.keys()])].filter(key => !currentVmKeys.has(key) && !excluded.has(key)).length;
  const effective = capacity(total, effectiveValues, { included: effectiveIncluded, excluded: effectiveExcluded, missing: effectiveMissing, complete: confirmed && effectiveMissing === 0 && effectiveIncluded > 0 }, now);

  let provisionedIncluded = 0, provisionedExcluded = 0, provisionedMissing = 0, estimated = false;
  const diskVolumes = new Map<string, number>(), provisionedValues: Metric[] = [];
  for (const vm of vms) {
    const inventory = vm.diskInventory;
    if (inventory && usable(inventory.evidence, now)) {
      const disks = inventory.disks.filter(disk => disk.pool === asgardPoolName);
      for (const disk of disks) {
        if (diskVolumes.has(disk.volume)) { if (diskVolumes.get(disk.volume) !== disk.bytes) estimated = true; continue; }
        diskVolumes.set(disk.volume, disk.bytes);
        provisionedValues.push(combined([inventory.evidence], disk.bytes, "bytes", now));
      }
      if (disks.length) provisionedIncluded++;
      else if (inventory.complete) provisionedExcluded++;
      if (!inventory.complete || !fresh(inventory.evidence, now)) provisionedMissing++;
    } else {
      provisionedMissing++;
      // The default Proxmox status reports a virtual disk capacity, not a complete disk inventory.
      const size = vm.metrics.diskTotalBytes;
      if (settings.poolConfirmed && usable(size, now) && size.unit === "bytes" && size.value > 0) {
        provisionedValues.push(size); provisionedIncluded++; estimated = true;
      }
    }
  }
  const provisioned = capacity(total, provisionedValues, { included: provisionedIncluded, excluded: provisionedExcluded, missing: provisionedMissing, complete: !estimated && provisionedMissing === 0 && vms.length > 0, estimated }, now);
  return { effective, provisioned };
}

export function asgardCoverage(value: AsgardCapacity | undefined) {
  return value ? `${value.complete ? "Cobertura completa" : "Cobertura parcial"} · ${value.included} VMs com dados · ${value.excluded} excluídas · ${value.missing} sem dados completos` : "Sem dados da capacidade";
}
export function asgardCompactStorage(host: Host, storage: Host["storages"][number], stale = false, now = Date.now()) {
  const value = host.asgardEffectiveStorage;
  const old = stale || value?.usagePercent?.quality === "stale" || !!value?.usagePercent?.validUntil && Date.parse(value.usagePercent.validUntil) <= now;
  return storage.name === asgardPoolName ? {
    label: old ? "VMs · antigo" : value?.complete ? "Uso das VMs" : "VMs · parcial", title: `Uso efetivo das VMs · ${asgardCoverage(value)}`, metric: value?.usagePercent, fixedLabel: true, effective: true,
  } : { label: storageName(storage.name), title: storage.name, metric: storage.metrics.diskUsagePercent ?? storage.metrics.diskUsedBytes, fixedLabel: storageName(storage.name) !== storage.name, effective: false };
}
