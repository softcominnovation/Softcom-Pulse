import { EvidenceTimeContext } from "../../components/dashboard/metrics";
import { VmTable } from "../../components/infrastructure/host-panels";
import { projectHostMemory } from "../../lib/monitoring/vm-memory";
import { resourceCardData } from "./resource-card-data";
import { useState } from "react";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import "../../components/dashboard/dashboard.css";

export function VmMemoryFixture({ detailed = false, agent = true, path = "/" }: { detailed?: boolean; agent?: boolean; path?: string }) {
  const [now] = useState(Date.now);
  const { hosts } = resourceCardData();
  hosts[1].metrics.memoryUsagePercent = { ...hosts[1].metrics.memoryUsagePercent!, value: 29.91, memoryBasis: "available" };
  const projected = projectHostMemory(hosts, { [hosts[1].hostKey]: agent ? "auto" : "hypervisor" });
  return <PathnameContext.Provider value={path}><EvidenceTimeContext.Provider value={now}><div style={{ width: 1200 }}><VmTable vms={projected[0].vms} hosts={projected} stale={false} detailed={detailed} /></div></EvidenceTimeContext.Provider></PathnameContext.Provider>;
}
