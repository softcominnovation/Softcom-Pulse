"use client";

import { displayName } from "@/lib/monitoring/display-names";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, Server } from "lucide-react";
import { asgardUrl, detailQuerySchema, selectHypervisor } from "@/lib/infrastructure/navigation";
import { EvidenceClock, ReadNotice, useHosts, useProblems } from "@/components/infrastructure/data";
import { DevicePanel, HostKpis, MetricList, VmStateSummary, VmTable } from "@/components/infrastructure/host-panels";
import { HistoryPanel, RangeControls } from "@/components/infrastructure/history-panel";
import { HistoryCache } from "@/components/infrastructure/use-history";
import { ProblemsPanel } from "@/components/infrastructure/problems-panel";
import { VmDetails } from "@/components/infrastructure/vm-details";
import { EvidenceTimeContext, MetricValue } from "@/components/dashboard/metrics";
import { filterVms, type VmStateFilter } from "@/lib/infrastructure/vm-list";
import type { Host } from "@/lib/monitoring/contracts";
import { asgardCoverage, storageName, type AsgardCapacity } from "@/lib/monitoring/asgard-storage";
import { metricValue, timestamp } from "@/lib/dashboard/format";
import { AsgardStorageSettingsDialog } from "@/components/admin/asgard-storage";

export function AsgardDetails({ query }: { query: Record<string, string | string[] | undefined> }) {
  const parsed = detailQuerySchema.safeParse(query);
  return <EvidenceClock><HistoryCache>{parsed.success ? <AsgardContent selection={parsed.data} /> : <div className="detail-not-found" role="alert"><h1>Parâmetros inválidos</h1><p>Confira o host, a VM e o período informados no endereço.</p><Link href="/asgard">Voltar ao ASGARD</Link></div>}</HistoryCache></EvidenceClock>;
}
function AsgardContent({ selection }: { selection: { hostKey?: string; vm?: string; range: "1h" | "24h" | "7d" } }) {
  const router = useRouter(), pathname = usePathname(), hosts = useHosts(), problems = useProblems();
  const result = hosts.data, host = result ? selectHypervisor(result, selection.hostKey) : undefined;
  const vm = host?.vms.find(item => item.vmKey === selection.vm && item.parentHostKey === host.hostKey);
  const stale = hosts.failed || !!result?.stale;
  const [lastVm, setLastVm] = useState<{ parent: string; key: string; name: string } | null>(null);
  if (vm && host && (lastVm?.parent !== host.hostKey || lastVm.key !== vm.vmKey || lastVm.name !== displayName(vm))) setLastVm({ parent: host.hostKey, key: vm.vmKey, name: displayName(vm) });
  const selectRef = useRef<HTMLSelectElement>(null), restoreFocus = useRef(false);
  useEffect(() => {
    if (restoreFocus.current) { selectRef.current?.focus({ preventScroll: true }); restoreFocus.current = false; }
  }, [selection.vm]);
  const agent = vm?.linuxHostKey ? result?.data.find(item => item.hostKey === vm.linuxHostKey && item.role === "linux") : undefined;
  const invalidVm = !!host && !!selection.vm && !vm;
  const navigate = (vmKey: string | undefined, range = selection.range) => router.push(asgardUrl(host!.hostKey, vmKey, range), { scroll: false });
  const controls = host && <><label className="resource-select-label" htmlFor="resource-select">Host ou VM do gráfico<select ref={selectRef} id="resource-select" value={selection.vm ?? ""} onChange={event => { restoreFocus.current = true; navigate(event.target.value || undefined); }}><option value="">{displayName(host)} · host</option>{host.vms.map(item => <option key={item.vmKey} value={item.vmKey}>VM {item.vmId ?? "—"} · {displayName(item)}</option>)}</select></label><RangeControls range={selection.range} onChange={range => navigate(selection.vm, range)} /></>;
  return <div className="infrastructure-details asgard-details">
    <Link className="details-back" href={selection.vm && host ? asgardUrl(host.hostKey, undefined, selection.range) : "/"}><ArrowLeft aria-hidden="true" />{selection.vm && host ? `Voltar ao ${displayName(host)}` : "Voltar ao dashboard"}</Link>
    <div className="dashboard-heading"><div><h1>{selection.vm ? vm ? `Detalhes da VM · ${displayName(vm)}` : "Detalhes da VM" : `Detalhes do ${host?.displayName ?? host?.name ?? "ASGARD"}`}</h1><p className="dashboard-subtitle">{selection.vm ? "Capacidade, métricas e histórico da máquina virtual selecionada." : "Armazenamento, capacidade e histórico do hipervisor."}</p></div></div>
    <ReadNotice result={result} failed={hosts.failed} refresh={hosts.refresh} label={selection.vm ? "VM" : "ASGARD"} />
    {result && !host && <section className="dashboard-panel"><div className="panel-empty" role="status"><h2>{selection.hostKey ? "Hipervisor não encontrado" : "Selecione um hipervisor"}</h2><p>{selection.hostKey ? "O recurso não está disponível no escopo atual." : "Não há uma seleção única disponível na coleta atual."}</p><ul>{result.data.filter(item => item.role === "hypervisor").map(item => <li key={item.hostKey}><Link href={asgardUrl(item.hostKey)}>{displayName(item)}</Link></li>)}</ul><Link href="/infraestrutura">Ver infraestrutura</Link></div></section>}
    {host && <>
      {invalidVm && <div className="detail-not-found" role="alert"><h2>VM não encontrada</h2>{lastVm?.parent === host.hostKey && lastVm.key === selection.vm && <p>Última identificação: {lastVm.name} · {displayName(host)}.</p>}<p>A VM selecionada não está disponível neste host. Ela pode ter saído da coleta ou estar fora do escopo operacional.</p><Link href={asgardUrl(host.hostKey, undefined, selection.range)}>Voltar ao host</Link></div>}
      {!selection.vm && <><HostKpis host={host} stale={stale} /><div className="asgard-detail-layout">
        <div className="asgard-storage"><DevicePanel title={`Armazenamento de ${displayName(host)}`} devices={host.storages.map(storage => ({ ...storage, name: storageName(storage.name) === storage.name ? storage.name : `${storageName(storage.name)} · ${storage.name}` }))} stale={stale} action={pathname === "/asgard" ? <AsgardStorageSettingsDialog hostKey={host.hostKey} onSaved={hosts.refresh} /> : undefined}>
          {pathname === "/asgard" && <><AsgardCapacityRow title="Uso efetivo das VMs" value={host.asgardEffectiveStorage} stale={stale} /><AsgardCapacityRow title="Capacidade provisionada às VMs" value={host.asgardProvisionedStorage} stale={stale} provisioned /></>}
        </DevicePanel><VmStateSummary vms={host.vms} stale={stale} /></div>
        <div className="asgard-host-history"><HistoryPanel resource={{ type: "host", hostKey: host.hostKey, reference: null }} range={selection.range} name={displayName(host)} host={host} origin="Hipervisor · Zabbix" controls={controls} /></div>
      </div></>}
      {vm && <VmDetails key={`${host.hostKey}:${vm.vmKey}`} vm={vm} agent={agent} parentName={displayName(host)} range={selection.range} stale={stale} controls={controls} />}
      <AsgardVmList key={host.hostKey} host={host} hosts={result?.data} stale={stale} selected={vm?.vmKey} range={selection.range} />
      {!selection.vm && <><div className="detail-two-columns"><section className="dashboard-panel"><div className="panel-heading"><Server aria-hidden="true" /><h2>{displayName(host)} · outras métricas atuais</h2></div><MetricList metrics={host.metrics} stale={stale} /></section><DevicePanel title="Rede por interface" devices={host.interfaces} stale={stale} network /></div><ProblemsPanel poll={problems} hostKeys={[host.hostKey]} /></>}
      {vm && <ProblemsPanel poll={problems} hostKeys={agent ? [agent.hostKey] : []} vm={vm} />}
    </>}
  </div>;
}

function AsgardCapacityRow({ title, value, stale, provisioned = false }: { title: string; value?: AsgardCapacity; stale: boolean; provisioned?: boolean }) {
  const used = value?.usedBytes, total = value?.totalBytes, excess = used?.value != null && total?.value != null && used.value > total.value ? used.value - total.value : null;
  return <article aria-label={title}><h3>{title}</h3><div className="device-amount"><span>{value?.complete ? "Uso" : "Cobertura parcial"}</span><MetricValue metric={value?.usagePercent} stale={stale} series="disk" compact /></div>
    <dl className="device-capacity"><div><dt>{provisioned ? "Provisionado" : "Usado"}</dt><dd><MetricValue metric={used} stale={stale} compact /></dd></div><div><dt>Capacidade do local-lvm</dt><dd><MetricValue metric={total} stale={stale} compact /></dd></div></dl>
    {provisioned && excess !== null && <p className="tone-warn">{value?.complete ? "Capacidade provisionada acima da capacidade física" : "Subtotal conhecido acima da capacidade física"} · {metricValue({ ...used!, value: excess })}</p>}
    {provisioned && !value?.complete && !value?.estimated && <p className="device-time">Inventário completo dos discos virtuais ainda não fornecido pelo Zabbix.</p>}
    <p className="device-time">{asgardCoverage(value)}{value?.estimated && " · estimativa pela capacidade virtual informada"}</p>
    <p className="device-time">Evidência: {timestamp(value?.usagePercent?.observedAt)}</p></article>;
}

function AsgardVmList({ host, hosts, stale, selected, range }: { host: Host; hosts?: Host[]; stale: boolean; selected?: string; range: "1h" | "24h" | "7d" }) {
  const now = useContext(EvidenceTimeContext), id = useId();
  const [query, setQuery] = useState(""), [state, setState] = useState<VmStateFilter>("");
  const visible = filterVms(host.vms, { query, state }, stale, now);
  const filtered = !!query.trim() || !!state;
  return <section className="dashboard-panel vm-detail-panel">
    <div className="panel-heading"><Server aria-hidden="true" /><h2>VMs dentro de {displayName(host)}</h2></div>
    <p className="history-origin">Selecione uma VM pelo nome para consultar seu histórico. Role a tabela para alcançar todas as colunas.</p>
    <div className="vm-list-toolbar" role="search" aria-label="Filtros das VMs deste hipervisor">
      <label className="resource-select-label" htmlFor={`${id}-search`}>Buscar VM<input id={`${id}-search`} type="search" placeholder="Nome no Zabbix ou no Pulse" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label className="resource-select-label" htmlFor={`${id}-state`}>Estado<select id={`${id}-state`} value={state} onChange={event => setState(event.target.value as VmStateFilter)}><option value="">Todos</option><option value="running">Em execução</option><option value="paused">Pausada</option><option value="stopped">Parada</option><option value="unknown">Sem estado atual</option></select></label>
      {filtered && <p className="vm-list-toolbar-count" role="status">{visible.length} de {host.vms.length} VMs</p>}
    </div>
    {visible.length || !filtered ? <VmTable vms={visible} hosts={hosts} stale={stale} detailed selected={selected} range={range} /> : <p className="panel-empty" role="status">Nenhuma VM corresponde aos filtros.</p>}
    <p className="panel-foot">Disco provisionado, filesystem e ocupação de pools são medidas distintas. Histórico consultado somente para os recursos exibidos.</p>
  </section>;
}
