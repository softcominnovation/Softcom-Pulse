import { keyParts, type ObservationContext } from "./observations.ts";
import type { Item } from "./types.ts";
import type { VirtualMachine } from "../../monitoring/contracts.ts";

export function vmDiskConfigItem(item: Item) {
  const { base, args } = keyParts(item.key_);
  const match = /^proxmox\.(qemu|lxc)\.(?:get\.)?config$/.exec(base);
  return !!match && args.length === 1 && new RegExp(`^${match[1]}/\\d+$`).test(args[0]);
}

function parseSize(size: string | undefined): number | null {
  const match = /^(\d+(?:\.\d+)?)([KMGTPE]?)$/i.exec(size ?? "");
  if (!match) return null;
  const value = Number(match[1]) * 1024 ** (match[2] ? "KMGTPE".indexOf(match[2].toUpperCase()) + 1 : 0);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function vmDiskInventory(item: Item | undefined, context: ObservationContext): VirtualMachine["diskInventory"] {
  if (!item) return undefined;
  const observed = context.evidence(item);
  if (!["fresh", "stale"].includes(observed.quality) || !observed.observedAt || !item.lastvalue) return undefined;
  let configuration: unknown;
  try {
    const parsed = JSON.parse(item.lastvalue);
    configuration = parsed?.data ?? parsed;
  } catch { return undefined; }
  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration) || !Object.keys(configuration).length) return undefined;
  const disks: NonNullable<VirtualMachine["diskInventory"]>["disks"] = [];
  let complete = true;
  for (const [key, value] of Object.entries(configuration)) {
    if (!/^(?:(?:scsi|sata|virtio|ide|efidisk|tpmstate|mp)\d+|rootfs)$/.test(key)) continue;
    if (typeof value !== "string") { complete = false; continue; }
    const [volume, ...options] = value.split(",");
    if (volume === "none" || volume === "cdrom" || options.includes("media=cdrom") || /^\//.test(volume) && /^mp\d+$/.test(key)) continue;
    const reference = /^(\S+?):([^,]+)$/.exec(volume.replace(/^(?:file|volume)=/, ""));
    const bytes = parseSize(options.find(option => option.startsWith("size="))?.slice(5));
    if (!reference || bytes === null) { complete = false; continue; }
    disks.push({ pool: reference[1], volume: `${reference[1]}:${reference[2]}`, bytes });
  }
  if (!disks.length && !("digest" in configuration) && !("name" in configuration) && !("hostname" in configuration)) complete = false;
  return { disks, complete, template: "template" in configuration && (configuration.template === 1 || configuration.template === "1"), evidence: { value: disks.length, unit: "count", quality: observed.quality, observedAt: observed.observedAt, validUntil: observed.validUntil } };
}
