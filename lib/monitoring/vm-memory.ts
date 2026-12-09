import type { Host, Metric, Metrics, VirtualMachine } from "./contracts.ts";

export type MemoryPreference = "auto" | "agent" | "hypervisor";
export const memoryKeys = ["memoryUsagePercent", "memoryUsedBytes", "memoryTotalBytes"] as const;
export function memoryDescription(metric?: Pick<Metric, "memoryBasis">) {
  return ({ available: "RAM do Agent · baseada em memória disponível", hypervisor: "RAM do hipervisor · ocupação externa da VM", nonfree: "RAM não livre · inclui cache recuperável", legacy: "RAM de snapshot anterior · critério não informado" })[metric?.memoryBasis ?? "legacy"];
}
function bundle(metrics: Metrics | undefined, basis: Metric["memoryBasis"]): Metrics {
  return Object.fromEntries(memoryKeys.map(key => [key, metrics?.[key] ? { ...metrics[key], memoryBasis: metrics[key]!.memoryBasis ?? basis } : undefined]));
}
function rank(metrics: Metrics, now: number) {
  const metric = metrics.memoryUsagePercent?.value != null ? metrics.memoryUsagePercent : metrics.memoryUsedBytes;
  if (!metric || metric.value === null || metric.value < 0 || (metric.unit === "percent" && metric.value > 100) || !["fresh", "stale"].includes(metric.quality)) return 2;
  return metric.quality === "fresh" && (!metric.validUntil || Date.parse(metric.validUntil) > now) ? 0 : 1;
}
/** Select the complete RAM bundle independently of CPU. Never splice guest used bytes into host capacity. */
export function resolveMemory(agent: Metrics | undefined, hypervisor: Metrics | undefined, preference: MemoryPreference = "auto", now = Date.now()): Metrics {
  const guest = bundle(agent, "legacy"), outside = bundle(hypervisor, "hypervisor");
  if (preference === "agent") return guest;
  if (preference === "hypervisor") return rank(outside, now) < 2 ? outside : guest;
  // Legacy guest snapshots have no evidence that their ratio uses MemAvailable.
  if (guest.memoryUsagePercent?.memoryBasis === "available" && rank(guest, now) === 0) return guest;
  if (rank(outside, now) === 0) return outside;
  if (guest.memoryUsagePercent?.memoryBasis === "available" && rank(guest, now) < 2) return guest;
  if (rank(outside, now) < 2) return outside;
  return guest;
}
export function linkedMemoryAgent(vm: VirtualMachine, hosts: Host[]): Host | undefined {
  if (!vm.linuxHostKey) return undefined;
  const matches = hosts.filter(h => h.role === "linux" && h.hostKey === vm.linuxHostKey);
  const links = hosts.flatMap(h => h.vms).filter(v => v.linuxHostKey === vm.linuxHostKey);
  return matches.length === 1 && links.length === 1 && links[0].vmKey === vm.vmKey && links[0].parentHostKey === vm.parentHostKey ? matches[0] : undefined;
}
export function projectVmMemory(vm: VirtualMachine, hosts: Host[], preferences: Record<string, MemoryPreference> = {}): VirtualMachine {
  const agent = linkedMemoryAgent(vm, hosts);
  return { ...vm, displayMemory: resolveMemory(agent?.metrics, vm.metrics, agent ? preferences[agent.hostKey] : "hypervisor") };
}
export function projectHostMemory(hosts: Host[], preferences: Record<string, MemoryPreference> = {}): Host[] {
  return hosts.map(host => ({ ...host, vms: host.vms.map(vm => projectVmMemory(vm, hosts, preferences)) }));
}
export function vmMemoryMetrics(vm: VirtualMachine): Metrics {
  return vm.displayMemory ?? bundle(vm.metrics, "hypervisor");
}
