import { useState, type CSSProperties } from "react";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { AsgardPanel } from "../../components/dashboard/asgard-panel";
import { EvidenceTimeContext } from "../../components/dashboard/metrics";
import { resourceCardData } from "./resource-card-data";
import "../../components/dashboard/dashboard.css";
import "../../components/dashboard/public-monitor.css";

export function AsgardStorageFixture({ path = "/", fontScale = 100, width = 680, effective = true }: { path?: string; fontScale?: number; width?: number; effective?: boolean }) {
  const [now] = useState(Date.now);
  const { hosts } = resourceCardData(), host = hosts[0];
  const sample = hosts[1].metrics.cpuUsagePercent!;
  host.metrics = { cpuUsagePercent: { ...sample, value: 30 }, memoryUsagePercent: { ...sample, value: 80 } };
  host.storages = ["muninn-pbs", effective ? "local-lvm" : "lvm", "local"].map((name, index) => ({ name, key: name, metrics: { diskUsagePercent: { ...sample, value: [58.4, 95.13, 17.1][index] } } }));
  host.asgardEffectiveStorage = { complete: true, included: 26, excluded: 6, missing: 0, usagePercent: { ...sample, value: 48.28 } };
  host.asgardProvisionedStorage = { complete: true, included: 32, excluded: 0, missing: 0, usagePercent: { ...sample, value: 126.57 } };
  return <PathnameContext.Provider value={path}><EvidenceTimeContext.Provider value={now}><div className={path === "/monitor" ? "public-monitor-stage" : undefined} style={{ width }}><div className="block-asgard_summary" data-monitor-font-scale={fontScale} style={{ "--monitor-font-scale": fontScale / 100 } as CSSProperties}><AsgardPanel data={{ host, vms: host.vms }} stale={false} /></div></div></EvidenceTimeContext.Provider></PathnameContext.Provider>;
}
