import "server-only";
import { z } from "zod";
import type { Host } from "../../monitoring/contracts.ts";
import { operationalVm, type AsgardAgentStorageSource } from "../../monitoring/asgard-storage.ts";
import { type MonitoringScope } from "./scope.ts";
import { itemSchema, tag, zabbixHostSchema, type Item, type Rpc } from "./types.ts";
import { keyParts, observationContext, opaqueReference } from "./observations.ts";
import { mapMetrics } from "./mapping.ts";
import { uniqueSources } from "./unique-sources.ts";

const metadata = { output: ["itemid", "hostid", "name", "key_", "type", "value_type", "units", "delay", "status", "state", "lastclock", "master_itemid"], selectTags: ["tag", "value"], selectPreprocessing: ["type", "params"], selectItemDiscovery: ["status"] };
const filesystemItems = (item: Item) => /^vfs\.fs\.(?:dependent\.)?size\[/.test(item.key_) && ["used", "total"].includes(keyParts(item.key_).args[1]) && item.itemDiscovery?.status !== "1";

/** Query only filesystem evidence from Agents outside the existing operational scope. */
export async function collectAsgardAgentStorage(rpc: Rpc, asgard: Host, hosts: Host[], vmLinks: MonitoringScope["vmLinks"], now: number, signal: AbortSignal): Promise<AsgardAgentStorageSource[]> {
  const vms = asgard.vms.filter(operationalVm);
  const reserved = new Set([...vmLinks.map(link => link.hostKey), ...vms.flatMap(vm => vm.linuxHostKey ? [vm.linuxHostKey] : [])]);
  const candidates = vms.filter(vm => !vm.linuxHostKey && !reserved.has(vm.name) && vm.name !== asgard.hostKey && vms.filter(other => other.name === vm.name).length === 1);
  if (!candidates.length) return [];
  if (candidates.length > 500 || signal.aborted) throw new Error("asgard_storage_agent_inventory_unavailable");
  const alreadyCollected = new Map(hosts.filter(host => host.role === "linux").map(host => [host.hostKey, host]));
  const result: AsgardAgentStorageSource[] = candidates.flatMap(vm => {
    const host = alreadyCollected.get(vm.name);
    return host ? [{ vmKey: vm.vmKey, hostKey: host.hostKey, filesystems: host.filesystems }] : [];
  });
  const names = candidates.filter(vm => !alreadyCollected.has(vm.name));
  if (!names.length) return result;
  const found = z.array(zabbixHostSchema).parse(await rpc("host.get", { output: ["hostid", "host", "name", "status"], filter: { host: names.map(vm => vm.name), status: "0" }, selectTags: ["tag", "value"], selectInterfaces: ["type", "main", "available"], limit: names.length + 1 }, signal));
  const matched = names.flatMap(vm => {
    const matches = found.filter(host => host.host === vm.name && host.status === "0" && host.interfaces.some(item => item.type === "1") && (!tag(host.tags, "pulse.parent") || tag(host.tags, "pulse.parent") === asgard.hostKey) && (!tag(host.tags, "pulse.vm") || tag(host.tags, "pulse.vm")?.split("/").at(-1) === vm.vmId));
    return matches.length === 1 ? [{ vm, host: matches[0] }] : [];
  });
  if (!matched.length) return result;
  const all: Item[] = [];
  const hostIds = matched.map(item => item.host.hostid);
  // Independent bounds keep this supplementary read away from Docker/item inventory limits.
  for (let offset = 0; offset < hostIds.length; offset += 25) {
    const batch = hostIds.slice(offset, offset + 25);
    const rows = z.array(itemSchema).parse(await rpc("item.get", { ...metadata, output: [...metadata.output, "lastvalue"], hostids: batch, search: { key_: ["vfs.fs.dependent.size[", "vfs.fs.size["] }, searchByAny: true, limit: 2001 }, signal));
    if (rows.length > 2000) throw new Error("asgard_storage_agent_inventory_too_large");
    all.push(...rows.filter(item => batch.includes(item.hostid) && filesystemItems(item)));
  }
  const items = new Map(all.map(item => [item.itemid, item]));
  for (let depth = 0; depth < 6; depth++) {
    const ids = [...new Set([...items.values()].map(item => item.master_itemid).filter(id => id !== "0" && !items.has(id)))];
    if (!ids.length || ids.length > 2000) break;
    const parents = z.array(itemSchema).parse(await rpc("item.get", { ...metadata, itemids: ids, limit: ids.length + 1 }, signal));
    if (!parents.length) break;
    for (const item of parents) if (ids.includes(item.itemid) && hostIds.includes(item.hostid)) items.set(item.itemid, item);
  }
  const context = observationContext([...items.values()], now);
  for (const { vm, host } of matched) {
    const groups = new Map<string, Item[]>();
    for (const item of all.filter(item => item.hostid === host.hostid)) {
      const name = keyParts(item.key_).args[0];
      if (name) groups.set(name, [...(groups.get(name) ?? []), item]);
    }
    const filesystems = [...groups.entries()].map(([name, group]) => ({ key: opaqueReference("device", host.host, "filesystems", name), name, filesystemType: tag(group[0].tags, "fstype") ?? null, metrics: mapMetrics(uniqueSources(group), context).metrics }));
    if (filesystems.length) result.push({ vmKey: vm.vmKey, hostKey: host.host, filesystems });
  }
  return result;
}
