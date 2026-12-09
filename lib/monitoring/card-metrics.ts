import { resolveMemory } from "./vm-memory.ts";
import type { CardMetric } from "../config/agent-monitoring.ts";
import { agentMonitoring, legacyCardMetrics } from "../config/agent-monitoring.ts";
import { agentBindingValid, agentCapacity } from "./agent-monitoring.ts";
import { filesystemCapacity } from "./filesystem-capacity.ts";
import type { ConfiguredResource, Host, Metrics, Metric, VirtualMachine } from "./contracts.ts";

export type CardMetricsSource = "agent" | "hypervisor";
/** Preference stored on host resource presentation. */
export type CardMetricsPreference = "auto" | "agent" | "hypervisor";

function usable(metric: Metric | undefined) {
  return metric != null && metric.value !== null;
}

function hasCpuOrRam(metrics: Metrics) {
  return usable(metrics.cpuUsagePercent) || usable(metrics.memoryUsagePercent) || usable(metrics.memoryUsedBytes);
}

function pickCpuRam(metrics: Metrics): Metrics {
  const next: Metrics = {};
  if (metrics.cpuUsagePercent) next.cpuUsagePercent = metrics.cpuUsagePercent;
  if (metrics.memoryUsagePercent) next.memoryUsagePercent = metrics.memoryUsagePercent;
  if (metrics.memoryUsedBytes) next.memoryUsedBytes = metrics.memoryUsedBytes;
  if (metrics.memoryTotalBytes) next.memoryTotalBytes = metrics.memoryTotalBytes;
  return next;
}

function linkedVm(hostKey: string, hosts: Host[]): VirtualMachine | undefined {
  const matches = hosts.flatMap(host => host.vms).filter(vm => vm.linuxHostKey === hostKey);
  return matches.length === 1 ? matches[0] : undefined;
}

/** CPU retains the existing preference; RAM is resolved independently using guest availability. */
export function resolveCardCpuRam(host: Host, hosts: Host[], preference: CardMetricsPreference = "auto"): { metrics: Metrics; source: CardMetricsSource } {
  if (host.role !== "linux") return { metrics: pickCpuRam(host.metrics), source: "hypervisor" };
  const vm = linkedVm(host.hostKey, hosts);
  const listing = vm && hasCpuOrRam(vm.metrics) ? pickCpuRam(vm.metrics) : null;
  const source = preference !== "agent" && listing ? "hypervisor" : "agent";
  return { source, metrics: { ...(source === "hypervisor" ? listing : pickCpuRam(host.metrics)), ...resolveMemory(host.metrics, vm?.metrics, preference) } };
}

export function mergeCardCpuRam(base: Metrics, preferred: Metrics): Metrics {
  return {
    ...base,
    ...preferred,
    cpuUsagePercent: preferred.cpuUsagePercent ?? base.cpuUsagePercent,
    memoryUsagePercent: "memoryUsagePercent" in preferred ? preferred.memoryUsagePercent : base.memoryUsagePercent,
    memoryUsedBytes: "memoryUsedBytes" in preferred ? preferred.memoryUsedBytes : base.memoryUsedBytes,
    memoryTotalBytes: "memoryTotalBytes" in preferred ? preferred.memoryTotalBytes : base.memoryTotalBytes,
  };
}

export function hostMetricsPreference(presentation: { metricsSource?: CardMetricsPreference } | undefined): CardMetricsPreference {
  return presentation?.metricsSource ?? "auto";
}

/** Explicit metrics own the minicard; legacy flags never produce a third reading. */
export function availabilityCardSlots(presentation: { showCpu?: boolean; showMemory?: boolean; showDisk?: boolean; cardMetrics?: readonly CardMetric[] }, resourceType: "host" | "docker_container" = "host"): CardMetric[] {
  if (presentation.cardMetrics) return [...presentation.cardMetrics];
  if (resourceType === "host") return legacyCardMetrics(presentation);
  const flagged: CardMetric[] = [];
  if (presentation.showCpu) flagged.push("cpu");
  if (presentation.showMemory) flagged.push("memory");
  return flagged;
}

/** Only legacy, unconfigured disk readings may use the root filesystem. */
export function availabilityDiskMetric(metrics: Metrics, filesystems: { name: string; metrics: Metrics }[] = []): Metric | undefined {
  const root = filesystems.find(fs => fs.name === "/");
  if (!root) return metrics.diskUsagePercent?.unit === "percent" ? metrics.diskUsagePercent : undefined;
  if (root.metrics.diskUsagePercent?.unit === "percent" && root.metrics.diskUsagePercent.value !== null) return root.metrics.diskUsagePercent;
  return filesystemCapacity([{ ...root, key: "root" }]).usagePercent;
}

export function resolveAvailabilityCardMetrics(resource: ConfiguredResource, hosts: Host[] = []): { metrics: Metrics; cardDiskLabel: string } {
  const target = resource.resource;
  const host = target && !("reference" in target) ? target : null;
  const preferred = host ? resolveCardCpuRam(host, hosts, hostMetricsPreference(resource.config.presentation)).metrics : {};
  const metrics = mergeCardCpuRam(resource.metrics, preferred);
  const hasSettings = !!resource.config.agentMonitoring && Object.keys(resource.config.agentMonitoring).length > 0;
  if (hasSettings) {
    const settings = agentMonitoring(resource.config.agentMonitoring);
    const capacity = resource.resolved && host && settings && agentBindingValid(host.hostKey, settings, hosts) ? agentCapacity(host, settings) : undefined;
    return {
      metrics: { ...metrics, diskUsagePercent: capacity?.usagePercent, diskUsedBytes: capacity?.usedBytes, diskTotalBytes: capacity?.totalBytes },
      cardDiskLabel: capacity?.coverage === "complete" ? `Armazenamento monitorado · ${capacity.filesystemKeys.length} ${capacity.filesystemKeys.length === 1 ? "volume" : "volumes"}` : "Capacidade configurada indisponível: confira os volumes e o vínculo da VM.",
    };
  }
  return {
    metrics: { ...metrics, diskUsagePercent: resource.resolved ? availabilityDiskMetric(resource.metrics, host?.filesystems) : undefined },
    cardDiskLabel: host?.filesystems.some(fs => fs.name === "/") ? "Filesystem raiz /" : "Disco do recurso",
  };
}
