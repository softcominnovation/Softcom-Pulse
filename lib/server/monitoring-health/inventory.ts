import "server-only";
import { z } from "zod";
import type { Host, Metric } from "../../monitoring/contracts.ts";
import type { StorageSnapshot } from "../../storage/contracts.ts";
import type { ZabbixHost, Rpc } from "../zabbix/types.ts";
import type { NotificationTarget } from "../notifications/targets.ts";
import { operationalVm } from "../../monitoring/asgard-storage.ts";
import { integrityAsgardRef, integrityInventoryKey } from "../../notifications/integrity.ts";
import { getDatabase } from "../database.ts";
import { putSetting, readIntegrityConfig, type Evidence, type IntegrityInventory, type IntegrityResource } from "./store.ts";

type Timed = { observedAt?: string | null; validUntil?: string | null; quality?: Metric["quality"] };
const time = (value: string | null | undefined) => Date.parse(value ?? "") || 0;
export function periodicEvidence(samples: (Timed | undefined)[], now: number): Evidence {
  const known = samples.flatMap(sample => {
    if (!sample || sample.quality === "unsupported" || sample.quality === "missing") return [];
    const observedAt = time(sample.observedAt), validUntil = time(sample.validUntil);
    return observedAt && observedAt <= now && validUntil > observedAt ? [{ observedAt, validUntil }] : [];
  });
  const latest = known.sort((a, b) => b.validUntil - a.validUntil || b.observedAt - a.observedAt)[0];
  return latest ? { ...latest, state: latest.validUntil > now ? "current" : "missing" } : { observedAt: 0, validUntil: 0, state: "unknown" };
}
function hostEvidence(host: Host, at: number) {
  const metrics = periodicEvidence([host.metrics.cpuUsagePercent, host.metrics.memoryUsagePercent, host.metrics.memoryAvailableBytes], at);
  return metrics.observedAt ? metrics : periodicEvidence([host.evidence], at);
}
const refsFor = (targets: NotificationTarget[], host: string) => targets.filter(target => target.enabled && target.kind === "resource" && target.identity.hostKey === host).map(target => target.ref);
function proxyOf(host: ZabbixHost | undefined) {
  const id = host?.monitored_by === "2" ? host.assigned_proxyid : host?.monitored_by === "1" ? host.proxyid : undefined;
  return id && id !== "0" ? id : undefined;
}
const suppressedHost = (host: ZabbixHost | undefined) => host?.status === "1" || host?.maintenance_status === "1";
const proxySchema = z.object({ proxyid: z.string().regex(/^\d+$/), name: z.string().min(1).max(256), lastaccess: z.string().regex(/^\d+$/).optional(), last_access: z.string().regex(/^\d+$/).optional() });
type Input = { hosts: Host[]; rawHosts: ZabbixHost[]; storage: StorageSnapshot; targets: NotificationTarget[]; asgardHostKey: string; rpc: Rpc; checkedAt: number; signal?: AbortSignal };

export async function captureIntegrityInventory(input: Input) {
  try {
    const config = await readIntegrityConfig();
    if (!Object.values(config.settings.rules).some(rule => rule.enabled)) return;
    const previous = (await getDatabase().query("SELECT value FROM pulse_settings WHERE key=$1", [integrityInventoryKey])).rows[0]?.value as IntegrityInventory | undefined;
    const { checkedAt, targets, rawHosts } = input;
    const rawByName = new Map(rawHosts.map(host => [host.host, host]));
    const byName = new Map(input.hosts.map(host => [host.hostKey, host]));
    const hosts: IntegrityResource[] = input.hosts.map(host => ({ key: host.hostKey, hostKey: host.hostKey, name: host.displayName ?? host.name,
      refs: refsFor(targets, host.hostKey), proxyId: proxyOf(rawByName.get(host.hostKey)),
      evidence: suppressedHost(rawByName.get(host.hostKey)) ? { observedAt: 0, validUntil: 0, state: "suppressed" } : hostEvidence(host, checkedAt) }));
    const asgard = hosts.find(host => host.key === input.asgardHostKey) ?? null;
    if (asgard && !asgard.refs.length) asgard.refs = [integrityAsgardRef];
    const vms: IntegrityResource[] = input.hosts.filter(host => host.role === "hypervisor").flatMap(host => host.vms.filter(operationalVm).map(vm => {
      const agent = vm.linuxHostKey ? byName.get(vm.linuxHostKey) : undefined;
      const rawAgent = agent ? rawByName.get(agent.hostKey) : undefined;
      const agentEnabled = !!agent && rawAgent?.status === "0";
      const vmMetrics = periodicEvidence([vm.metrics.cpuUsagePercent, vm.metrics.memoryUsagePercent], checkedAt);
      const vmEvidence = vmMetrics.observedAt ? vmMetrics : periodicEvidence([vm.evidence], checkedAt);
      const stateFresh = time(vm.evidence.validUntil) > checkedAt && time(vm.evidence.observedAt) <= checkedAt;
      const old = previous?.vms.find(item => item.key === vm.vmKey);
      const evidence = vm.state === "paused" && stateFresh || !stateFresh && old?.evidence.state === "suppressed" || suppressedHost(rawByName.get(host.hostKey)) || suppressedHost(rawAgent)
        ? { ...vmEvidence, state: "suppressed" as const } : vm.state === "stopped" && stateFresh ? { observedAt: time(vm.evidence.observedAt), validUntil: time(vm.evidence.validUntil), state: "down" as const, failedSince: old?.evidence.state === "down" ? old.evidence.failedSince ?? checkedAt : checkedAt }
          : agentEnabled ? hostEvidence(agent!, checkedAt) : vmEvidence;
      return { key: vm.vmKey, name: vm.displayName ?? vm.name, hostKey: host.hostKey,
        refs: agent ? refsFor(targets, agent.hostKey) : [], evidence, proxyId: proxyOf(agentEnabled ? rawAgent : rawByName.get(host.hostKey)), agentCoverage: agentEnabled, expectedRunning: vm.state === "running" || vm.state === "stopped" && stateFresh };
    }));
    for (const old of previous?.vms ?? []) {
      if (config.settings.vmKeys.includes(old.key) && !vms.some(vm => vm.key === old.key) && old.evidence.state !== "suppressed") {
        vms.push({ ...old, agentCoverage: !!old.agentCoverage, expectedRunning: true, evidence: { ...old.evidence, validUntil: Math.min(old.evidence.validUntil, checkedAt), state: "missing" } });
      }
    }
    const storages: IntegrityResource[] = targets.filter(target => target.kind === "storage" && target.critical && target.enabled).map(target => {
      const storage = input.storage.items.find(item => item.hostid === target.identity.hostId);
      const intentionallyExcluded = storage?.monitoringEnabled === false || input.storage.absent.some(item => item.hostid === target.identity.hostId && item.resolution === "tag_missing");
      const host = storage ? rawByName.get(storage.technicalName) : undefined;
      let evidence = periodicEvidence(storage ? [storage.evidence, storage.metrics.cpuUsagePercent, storage.metrics.memoryUsagePercent] : [], checkedAt);
      const volumeKeys = Array.isArray(target.identity.filesystemKeys) ? target.identity.filesystemKeys : [];
      if (storage && volumeKeys.length) {
        const volumeEvidence = volumeKeys.map(key => periodicEvidence([storage.volumes.find(volume => volume.key === key)?.metrics.diskUsedBytes], checkedAt));
        const weakest = volumeEvidence.find(item => item.state !== "current");
        if (weakest) evidence = weakest;
      }
      if (intentionallyExcluded || suppressedHost(host)) evidence = { ...evidence, state: "suppressed" };
      else if (input.storage.status !== "ok") evidence = { ...evidence, state: "unknown" };
      return { key: target.ref, name: target.label, hostKey: storage?.technicalName ?? String(target.identity.hostId), refs: [target.ref], proxyId: proxyOf(host), evidence };
    });
    let proxies: IntegrityInventory["proxies"] = null;
    const proxyIds = [...new Set([...hosts, ...storages].flatMap(host => host.proxyId ? [host.proxyId] : []))];
    if (config.settings.rules.proxy.enabled && proxyIds.length <= 100) {
      try {
        // This optional query runs after primary publication/notifications. A short independent
        // deadline prevents a completed primary cycle from starving proxy evidence on busy hosts.
        const result = proxyIds.length ? z.array(proxySchema).max(100).parse(await input.rpc("proxy.get", { proxyids: proxyIds, output: ["proxyid", "name", "lastaccess", "operating_mode"], limit: 101 }, AbortSignal.timeout(1800))) : [];
        proxies = result.length === proxyIds.length ? result.map(proxy => ({ id: proxy.proxyid, name: proxy.name, lastAccess: Number(proxy.lastaccess ?? proxy.last_access ?? 0) * 1000,
          refs: [...new Set([...hosts, ...storages].filter(host => host.proxyId === proxy.proxyid).flatMap(host => host.refs))], hosts: hosts.filter(host => host.proxyId === proxy.proxyid).map(host => host.key) })) : null;
      } catch { console.error(JSON.stringify({ event: "monitoring_health_proxy_lookup_unavailable" })); }
    }
    const criticalRefs = new Set(targets.filter(target => target.critical && target.enabled).map(target => target.ref));
    const expectedVms = vms.filter(vm => config.settings.vmKeys.includes(vm.key) || vm.refs.some(ref => criticalRefs.has(ref)));
    const snapshot: IntegrityInventory = { checkedAt, asgard, hosts: hosts.slice(0, 500), vms: expectedVms.slice(0, 1000), storages, proxies };
    await putSetting(getDatabase(), integrityInventoryKey, snapshot);
  } catch { console.error(JSON.stringify({ event: "monitoring_health_inventory_failed" })); }
}
