import type { Host, History } from "../../monitoring/contracts.ts";
import { linkedMemoryAgent, resolveMemory, type MemoryPreference } from "../../monitoring/vm-memory.ts";
import { sourceKey, type SourceBindings } from "./bindings.ts";

/** Reuse collected bindings; never approximate a historical ratio with today's capacity. CPU bindings stay untouched. */
export function memoryHistorySource(target: History["resource"], hosts: Host[], preferences: Record<string, MemoryPreference>, bindings: SourceBindings) {
  const source = bindings[sourceKey(target.type, target.hostKey, target.reference)];
  if (!source || !["host", "vm"].includes(target.type)) return source;
  const host = hosts.find(h => h.hostKey === target.hostKey);
  const matches = hosts.flatMap(h => h.vms).filter(v => target.type === "vm" ? v.parentHostKey === target.hostKey && v.vmKey === target.reference : v.linuxHostKey === target.hostKey);
  const vm = matches.length === 1 ? matches[0] : undefined;
  const agent = target.type === "host" && host?.role === "linux" ? host : vm ? linkedMemoryAgent(vm, hosts) : undefined;
  if (target.type === "host" && host?.role !== "linux") return source;
  const outside = vm ? bindings[sourceKey("vm", vm.parentHostKey, vm.vmKey)] : undefined;
  const guest = agent ? bindings[sourceKey("host", agent.hostKey)] : undefined;
  const memory = resolveMemory(agent?.metrics, vm?.metrics, agent ? preferences[agent.hostKey] : "hypervisor");
  const basis = memory.memoryUsagePercent?.memoryBasis ?? memory.memoryUsedBytes?.memoryBasis;
  const selected = basis === "hypervisor" ? outside : guest;
  const selectedBindings = selected?.bindings.filter(b => b.key.startsWith("memory") && (basis !== "available" || b.memoryBasis === "available" || b.memoryBasis === "nonfree")) ?? [];
  return { ...source, memoryHistoryMissing: basis === "available" && !selectedBindings.some(b => b.key === "memoryUsagePercent"), bindings: [
    ...source.bindings.filter(b => !b.key.startsWith("memory")),
    ...selectedBindings.map(b => ({ ...b, memoryBasis: b.memoryBasis ?? basis ?? "legacy" as const })),
    ...(basis !== "hypervisor" ? (outside?.bindings.filter(b => b.key.startsWith("memory")).map(b => ({ ...b, key: b.key.replace(/^memory/, "memoryHypervisor"), memoryBasis: "hypervisor" as const })) ?? []) : []),
  ] };
}
