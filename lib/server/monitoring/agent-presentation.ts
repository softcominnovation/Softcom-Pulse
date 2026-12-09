import { projectHostMemory, type MemoryPreference } from "../../monitoring/vm-memory.ts";
import "server-only";
import { getPrisma } from "../prisma.ts";
import type { Host } from "../../monitoring/contracts.ts";
import { agentMonitoring, cardMetricsSchema } from "../../config/agent-monitoring.ts";
import { agentCapacity, agentBindingValid } from "../../monitoring/agent-monitoring.ts";

export async function withAgentCards(hosts: Host[]): Promise<Host[]> {
  const configs = await getPrisma().monitoredResourceConfig.findMany({ where: { resourceType: "host", zabbixHostKey: { in: hosts.filter(host => host.role === "linux").map(host => host.hostKey) } } });
  const preferences = Object.fromEntries(configs.filter(c => c.enabled).map(c => {
    const p = c.presentation as Record<string, unknown>;
    return [c.zabbixHostKey, (p.metricsSource === "agent" || p.metricsSource === "hypervisor" ? p.metricsSource : "auto") as MemoryPreference];
  }));
  return projectHostMemory(hosts, preferences).map(host => {
    const config = configs.find(config => config.zabbixHostKey === host.hostKey);
    const settings = agentMonitoring(config?.agentMonitoring);
    if (!settings || !agentBindingValid(host.hostKey, settings, hosts)) return host;
    const presentation = config?.presentation as Record<string, unknown>;
    return { ...host, agentCard: { capacity: agentCapacity(host, settings), cardMetrics: cardMetricsSchema.safeParse(presentation.cardMetrics).data, metricsSource: presentation.metricsSource === "agent" ? "agent" : presentation.metricsSource === "hypervisor" ? "hypervisor" : "auto" } };
  });
}
