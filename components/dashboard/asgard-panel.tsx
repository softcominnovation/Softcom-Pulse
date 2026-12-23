import { useIncidentAttributes } from "@/components/notifications/incident-highlight";
import { PlaceLink } from "@/components/layout/place-link";
import { ArrowRight, HardDrive, Server } from "lucide-react";
import { useContext, type CSSProperties } from "react";
import type { OptionsByType } from "@/lib/config/presentation";
import { selectVms } from "@/lib/dashboard/block-options";
import type { AsgardSummary, VirtualMachine } from "@/lib/monitoring/contracts";
import { number, timestamp } from "@/lib/dashboard/format";
import { VmTable } from "@/components/infrastructure/host-panels";
import { EvidenceTimeContext, MetricValue, Status } from "./metrics";
import { ServiceTitle } from "./service-title";
import { asgardCompactStorage } from "@/lib/monitoring/asgard-storage";
import { integrityAsgardId } from "@/lib/notifications/integrity";

function evidenceOld(vm: { evidence: VirtualMachine["evidence"] }, stale: boolean, now: number) {
  return stale || !vm.evidence.observedAt || !!vm.evidence.validUntil && Date.parse(vm.evidence.validUntil) < now;
}

export function AsgardPanel({ data, stale, detailed = false, options }: { data: AsgardSummary; stale: boolean; detailed?: boolean; options?: OptionsByType["asgard_summary"] }) {
  const incident = useIncidentAttributes();
  const { host, vms } = data, now = useContext(EvidenceTimeContext);
  const visible = options ? selectVms(vms, options, stale, now) : vms;
  const running = vms.filter(vm => vm.state === "running" && !evidenceOld(vm, stale, now)).length;
  const unknown = vms.filter(vm => vm.state === "unknown" || evidenceOld(vm, stale, now)).length;
  return <section {...(data.resourceConfigId ? incident("resource", data.resourceConfigId) : incident("integrity", integrityAsgardId))} className={`dashboard-panel asgard-panel ${detailed ? "asgard-detailed" : "asgard-compact"}`} style={options ? { "--visible-rows": options.visibleRows } as CSSProperties : undefined}>
    <div className="panel-heading"><Server aria-hidden="true" /><ServiceTitle status={host && <Status value={host.availability} stale={evidenceOld(host, stale, now)} />}><h2>{host?.displayName ?? host?.name ?? "Asgard"} · armazenamento & VMs</h2></ServiceTitle>{!detailed && host && <PlaceLink className="panel-link" href={`/asgard?hostKey=${encodeURIComponent(host.hostKey)}`} hideWhenClosed>Ver ASGARD<ArrowRight aria-hidden="true" /></PlaceLink>}</div>
    {!host ? <p className="panel-empty">Sem dados do hipervisor na coleta atual.</p> : <>
      <div className="asgard-content">
        <div className="asgard-context">
          <div className="asgard-overview">
            {detailed && <div className="asgard-identity">{host.hostKey !== host.name && <strong>{host.hostKey}</strong>}<p>Evidência: {timestamp(host.evidence.observedAt)}</p></div>}
            <dl className="asgard-metrics"><div><dt>CPU</dt><dd><MetricValue metric={host.metrics.cpuUsagePercent} stale={stale} compact={!detailed} /></dd></div><div><dt>RAM</dt><dd><MetricValue metric={host.metrics.memoryUsagePercent ?? host.metrics.memoryUsedBytes} stale={stale} series="memory" compact={!detailed} /></dd></div></dl>
          </div>
          <div className="storage-summary">
            {detailed && <h3><HardDrive aria-hidden="true" />Armazenamento</h3>}
            {host.storages.length ? <div className="storage-grid" tabIndex={!detailed ? 0 : undefined} role="region" aria-label="Armazenamento do hipervisor">{host.storages.map(storage => { const item = asgardCompactStorage(host, storage, stale, now); return <article key={storage.key}><h4 title={item.title} className={item.fixedLabel && !detailed ? "asgard-storage-label" : undefined}>{item.label}</h4><MetricValue metric={item.metric} stale={stale} series="disk" compact={!detailed} compactQuality={!item.effective} />{detailed && <><p className="storage-capacity">Total</p><MetricValue metric={storage.metrics.diskTotalBytes} stale={stale} compact /></>}</article>; })}</div> : <p className="storage-empty">Armazenamento não informado pela origem.</p>}
          </div>
        </div>
        <div className="asgard-machines">
          {detailed && <div className="vm-caption"><h3>Máquinas virtuais <span>{number(vms.length)}</span></h3><p>Role a tabela para ver todas as colunas e VMs.</p></div>}
          {visible.length !== vms.length && <p className="panel-foot">{visible.length} exibidas de {vms.length} VMs · {visible.length ? "Filtro aplicado" : "Nenhuma VM corresponde ao filtro"}</p>}
          {(visible.length > 0 || !vms.length) && <VmTable vms={visible} stale={stale} detailed={detailed} />}
        </div>
      </div>
      <footer className="panel-foot asgard-foot"><div className="metric-legend" aria-label="Legenda das métricas"><span>CPU</span><span>RAM</span><span>Disco</span></div><p>{number(running)} em execução de {number(vms.length)} VMs{unknown > 0 && ` · ${number(unknown)} sem estado atual`}</p>{detailed && <p>Perspectiva do hipervisor · valores atuais · as cores identificam métricas, não severidade. Storages não são somados; disco da VM não representa ocupação interna do sistema operacional.</p>}</footer>
    </>}
  </section>;
}
