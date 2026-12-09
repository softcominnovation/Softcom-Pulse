"use client";
import { vmMemoryMetrics } from "@/lib/monitoring/vm-memory";

import type { ReactNode } from "react";
import type { Metric } from "@/lib/monitoring/contracts";
import { isOld, metricValue, number, qualityText } from "@/lib/dashboard/format";
import { currentMetric } from "@/lib/dashboard/service-availability";
import { evidenceExpired } from "@/lib/infrastructure/navigation";
import {
  emptyTexts, HOST_LOAD_BAD_PERCENT, HOST_LOAD_WARN_PERCENT, SIGNAL_QUEUE_AGE_BAD_SECONDS, SIGNAL_QUEUE_AGE_WARN_SECONDS, statusPill,
  STORAGE_BAD_PERCENT, STORAGE_WARN_PERCENT, type PainelInput, type PainelView, type ProblemView,
} from "@/lib/painel/view";
import { vmsFooter, type OpenSpec } from "@/lib/painel/rows";
import { Icon } from "./icons";
import { Fact, inWindow, Legend, metricText, Rel, Rich, Strip, Tag, Tile, type Demote, type TileMetric } from "./parts";

export type OpenHandler = (spec: OpenSpec, key: string) => void;

function ListButton({ dataKey, spec, onOpen, className, children }: { dataKey: string; spec: OpenSpec; onOpen: OpenHandler; className?: string; children: ReactNode }) {
  return <button type="button" className={`mon-li${className ? ` ${className}` : ""}`} data-key={dataKey} aria-haspopup="dialog" onClick={() => onOpen(spec, dataKey)}>
    {children}
    <Icon name="chevR" className="mon-chev" />
  </button>;
}

export function AppsList({ view, d, onOpen }: { view: PainelView; d: Demote; onOpen: OpenHandler }) {
  if (!view.apps.items.length) return <p className="mon-empty">{view.apps.emptyText ?? emptyTexts.apps}</p>;
  return <ul className="mon-list">{view.apps.items.map(app => <li key={app.id}>
    <ListButton dataKey={`li-app-${app.id}`} spec={{ kind: "app", id: app.id }} onOpen={onOpen}>
      <span className="mon-li-main"><span className="mon-li-name">{app.name}</span><span className="mon-li-sub">{app.description}{app.critical ? " · crítica" : ""}</span></span>
      <span className="mon-li-strip"><Strip slots={app.strip} origin="probe" /></span>
      <span className="mon-li-end"><Tag tone={d(app.tone)}>{app.label}</Tag><span className="mon-li-num">{app.latency} · {app.uptime}</span></span>
    </ListButton>
  </li>)}</ul>;
}

export function ResourcesList({ view, d, onOpen }: { view: PainelView; d: Demote; onOpen?: OpenHandler }) {
  if (!view.criticalResources.length) return <p className="mon-empty">{emptyTexts.criticalResources}</p>;
  return <ul className="mon-list">{view.criticalResources.map(resource => {
    const inner = <>
      <span className="mon-li-main"><span className="mon-li-name">{resource.name}</span><span className="mon-li-sub">{[resource.kind, resource.machine, resource.serviceType].filter(Boolean).join(" · ")}</span></span>
      <span className="mon-li-end"><Tag tone={d(resource.tone)}>{resource.label}</Tag><span className="mon-li-num">CPU {metricText(resource.cpu)} · RAM {metricText(resource.ram)}</span></span>
    </>;
    return <li key={resource.id}>{onOpen
      ? <ListButton dataKey={`li-res-${resource.id}`} spec={{ kind: "resource", id: resource.id }} onOpen={onOpen} className="no-strip">{inner}</ListButton>
      : <div className="mon-li is-static no-strip">{inner}</div>}</li>;
  })}</ul>;
}

export function VpsList({ view, d, onOpen }: { view: PainelView; d: Demote; onOpen: OpenHandler }) {
  if (!view.vps.length) return <p className="mon-empty">{emptyTexts.vps}</p>;
  return <ul className="mon-list">{view.vps.map(vps => <li key={vps.id}>
    <ListButton dataKey={`li-vps-${vps.id}`} spec={{ kind: "vps", id: vps.id }} onOpen={onOpen}>
      <span className="mon-li-main"><span className="mon-li-name">{vps.name}</span><span className="mon-li-sub">{vps.provider} · {vps.network} · CPU {vps.cpuText} · RAM {vps.ramText} · Disco {vps.diskText}</span></span>
      <span className="mon-li-strip"><Strip slots={vps.strip} origin="vps" /></span>
      <span className="mon-li-end"><Tag tone={d(vps.tone)}>{vps.label}</Tag><span className="mon-li-num">{vps.uptime} · <Rel iso={vps.checkedAt} /></span></span>
    </ListButton>
  </li>)}</ul>;
}

export function ProblemsList({ view, d, onOpen }: { view: PainelView; d: Demote; onOpen: OpenHandler }) {
  if (!view.problems.length) return <p className="mon-empty">{view.problemsMeta.emptyText ?? "—"}</p>;
  const stale = view.mode === "stale";
  return <>
    {stale && <p className="mon-held-note is-spaced">Leitura do Zabbix desatualizada: {emptyTexts.problemsStale} A lista abaixo é a última leitura.</p>}
    <ul className="mon-list">{view.problems.map(problem => <li key={problem.id}>
      <ListButton dataKey={`li-prob-${problem.id}`} spec={{ kind: "problem", id: problem.id }} onOpen={onOpen} className="no-strip">
        <span className="mon-li-main"><span className="mon-li-name">{problem.resource}</span><span className="mon-li-sub">{problem.text}</span></span>
        <span className="mon-li-end"><Tag tone={stale ? "unknown" : d(problem.tone)} solid={problem.severity === 5 || problem.severity === 3}>{problem.label}</Tag><span className="mon-li-num"><Rel iso={problem.startedAt} /></span></span>
      </ListButton>
    </li>)}</ul>
    <p className="mon-note">Um evento do Zabbix vira uma entrada por recurso relacionado.</p>
  </>;
}

type StorageTile = TileMetric & { name: string };
export function AsgardDetail({ view, input, d, focus, now }: { view: PainelView; input: PainelInput; d: Demote; focus: string | null; now: number }) {
  const g = view.asgard;
  if (!g.available) return <p className="mon-empty">{g.emptyText ?? emptyTexts.asgard}</p>;
  const stale = !!input.result?.stale;
  let full: StorageTile | null = g.fullestStorage;
  if (!full && stale) {
    // Com o Zabbix velho, fullestStorage vem vazio: mostra a última leitura apagada, como CPU e RAM.
    const raw = (input.result?.data.asgardSummary.host?.storages ?? [])
      .filter(s => s.metrics.diskUsagePercent?.value != null)
      .sort((a, b) => b.metrics.diskUsagePercent!.value! - a.metrics.diskUsagePercent!.value!)[0];
    if (raw) full = { name: raw.name, valid: false, old: true, text: `${number(raw.metrics.diskUsagePercent!.value, 1)}%`, note: "Dado desatualizado", meter: null, tone: null };
  }
  const vms = input.result?.data.asgardSummary.vms ?? [];
  return <>
    <div className="mon-tags is-spaced"><Tag tone={d(g.status.tone)}>{g.status.label}</Tag></div>
    <div className="mon-tiles">
      <Tile label="CPU" kind="cpu" metric={g.cpu} />
      <Tile label="RAM" kind="ram" metric={g.ram} />
      {full
        ? <Tile label="Storage mais cheio" kind="disk" metric={full} extraNote={full.name} />
        : <Tile label="Storage mais cheio" kind="disk" metric={{ valid: false, old: false, text: "Sem dados", note: g.storagesCount ? "Sem leitura válida" : emptyTexts.storages, meter: null, tone: null }} />}
    </div>
    <h3 className="mon-sub-h">Armazenamento</h3>
    {g.storages.length ? <ul>{g.storages.map(storage => {
      const tone = storage.valid ? (storage.tone ?? "none") : "unknown";
      return <li key={storage.key} className={`mon-sto${focus === storage.key ? ` is-focus t-${storage.tone ?? "unknown"}` : ""}`}>
        <span className="mon-sto-name">{storage.name}{storage.valid ? null : <small>Dado desatualizado</small>}</span>
        <span className="mon-meter mon-m-disk">{storage.meter != null && <i style={{ width: `${storage.meter}%` }} />}</span>
        <span className={`mon-sto-v num mon-tv-${tone}`}>{metricText(storage)}</span>
      </li>;
    })}</ul> : <p className="mon-empty">{emptyTexts.storages}</p>}
    <h3 className="mon-sub-h">Máquinas virtuais · {vmsFooter(g) ?? ""}</h3>
    <div className="mon-vms">{vms.map(vm => {
      const pill = statusPill(vm.state, evidenceExpired(vm, stale, now));
      return <div key={vm.vmKey} className={`mon-vm${focus === vm.vmKey ? ` is-focus t-${pill.tone}` : ""}`}><b>{vm.displayName ?? vm.name}</b><Tag tone={d(pill.tone)}>{pill.label}</Tag></div>;
    })}</div>
    <p className="mon-note">A cor da barra identifica a métrica (CPU verde, RAM azul, Disco âmbar); a gravidade aparece no número. Limites do painel: CPU e RAM em atenção a partir de {HOST_LOAD_WARN_PERCENT}% e críticos a partir de {HOST_LOAD_BAD_PERCENT}%; storage em atenção a partir de {STORAGE_WARN_PERCENT}% e crítico a partir de {STORAGE_BAD_PERCENT}%.</p>
  </>;
}

export function SignalDetail({ view, d }: { view: PainelView; d: Demote }) {
  const s = view.signal;
  if (!s.available) return <p className="mon-empty">{s.emptyText ?? emptyTexts.signal}</p>;
  return <>
    <div className="mon-tags is-spaced"><Tag tone={d(s.stateTone)}>{s.label}</Tag></div>
    <p className="mon-note is-tight">Estado do alvo: {s.label}. O estado não reflete fila nem dead letter; os alertas abaixo, sim.</p>
    {s.queues.length > 0 && <div className="mon-qs">{s.queues.map(queue => <div key={queue.id} className={`mon-q t-${d(queue.tone)}`}>
      <span className="mon-q-l"><span className="mon-dot" />{queue.text}</span><span className="mon-q-v num">{queue.valueText}</span>
    </div>)}</div>}
    {s.oldestText && <p className="mon-lead"><span className={`mon-state t-${d(s.oldestTone ?? "unknown")}`}><Rich text={s.oldestText} /></span> <span className="mon-meta is-inline">· limite do painel: atenção acima de {SIGNAL_QUEUE_AGE_WARN_SECONDS} s, crítico acima de {SIGNAL_QUEUE_AGE_BAD_SECONDS} s</span></p>}
    {s.alerts.length > 0 && <>
      <h3 className="mon-sub-h">Alertas</h3>
      <ul className="mon-alerts">{s.alerts.map(alert => <li key={alert.id} className={`t-${d(alert.tone)}`}><span className="mon-dot" /><span><Rich text={alert.text} />{alert.proposal ? <> <span className="mon-prop">limite do painel</span></> : <> <small>Evento do Signal</small></>}</span></li>)}</ul>
    </>}
    <h3 className="mon-sub-h">Últimos 40 ciclos</h3>
    <Strip slots={s.strip} origin="signal" big />
    <Legend origin="signal" />
    <dl className="mon-facts is-spaced-lg">
      <Fact label="Workers">{s.workers}</Fact>
      <Fact label="Latência" num>{s.latency}</Fact>
      <Fact label={`Disponível ${inWindow(s.uptimeWindow)}`} num>{s.uptime}</Fact>
      <Fact label="Última consulta"><Rel iso={s.checkedAt} /></Fact>
    </dl>
    {s.events.length > 0 && <>
      <h3 className="mon-sub-h">Eventos de atenção do Signal</h3>
      <ul className="mon-alerts">{s.events.map(event => <li key={event.id} className={`t-${d(event.tone)}`}><span className="mon-dot" /><span><Rich text={event.text} /></span></li>)}</ul>
    </>}
    {s.others.length > 0 && <>
      <h3 className="mon-sub-h">Outros alvos</h3>
      <ul className="mon-list">{s.others.map(other => <li key={other.id}><div className="mon-li is-static">
        <span className="mon-li-main"><span className="mon-li-name">{other.name}</span><span className="mon-li-sub">{other.critical ? "Crítico" : "Não crítico"}</span></span>
        <span className="mon-li-strip"><Strip slots={Array.from({ length: 40 }, () => null)} origin="signal" /></span>
        <span className="mon-li-end"><Tag tone={d(other.tone)}>{other.label}</Tag></span>
      </div></li>)}</ul>
    </>}
  </>;
}

export function ProblemBlock({ problem, d, stale, flat }: { problem: ProblemView; d: Demote; stale: boolean; flat?: boolean }) {
  return <div className={`mon-pblock${flat ? " is-flat" : ""}`}>
    <p className="mon-lead"><Tag tone={stale ? "unknown" : d(problem.tone)} solid={problem.severity === 5 || problem.severity === 3}>{problem.label}</Tag> <Rich text={problem.text} /></p>
    <dl className="mon-facts">
      <Fact label="Início" num>{problem.time}</Fact>
      <Fact label="Em aberto"><Rel iso={problem.startedAt} /></Fact>
    </dl>
    {problem.original && <div className="mon-origin"><h3 className="mon-sub-h is-first">Descrição da origem</h3><p>{problem.original}</p></div>}
  </div>;
}

function vmMetric(metric: Metric | undefined, stale: boolean, now: number): TileMetric {
  const valid = currentMetric(metric, stale, now);
  return {
    valid, old: !!metric && isOld(metric, stale, now), text: metricValue(metric), note: qualityText(metric, stale, now),
    meter: valid && metric!.unit === "percent" && metric!.value !== null ? Math.max(0, Math.min(100, metric!.value)) : null, tone: null,
  };
}
/** A própria VM (estado e carga vistos pelo hipervisor), antes do quadro do ASGARD. */
export function VmBlock({ input, vmKey, d, now }: { input: PainelInput; vmKey: string; d: Demote; now: number }) {
  const result = input.result;
  const vm = result?.data.asgardSummary.vms.find(item => item.vmKey === vmKey);
  if (!result || !vm) return null;
  const stale = !!result.stale;
  const pill = statusPill(vm.state, evidenceExpired(vm, stale, now));
  const cpus = vm.metrics.provisionedCpuCount?.value;
  return <>
    <h3 className="mon-sub-h">Esta VM</h3>
    <div className="mon-tags"><Tag tone={d(pill.tone)}>Estado no hipervisor: {pill.label}</Tag></div>
    <dl className="mon-facts is-spaced">
      <Fact label="Identificador" num>{vm.vmKey}</Fact>
      <Fact label="vCPUs" num>{cpus ? number(cpus) : "—"}</Fact>
    </dl>
    <div className="mon-tiles two">
      <Tile label="CPU da VM" kind="cpu" metric={vmMetric(vm.metrics.cpuUsagePercent, stale, now)} />
      <Tile label="RAM da VM" kind="ram" metric={vmMetric(vmMemoryMetrics(vm).memoryUsagePercent, stale, now)} />
    </div>
  </>;
}
