import { useId, useMemo } from "react";
import { number } from "@/lib/dashboard/format";
import type { OpenSpec } from "@/lib/painel/rows";
import { panelServiceRows, type PanelServiceRow, type ServiceReading } from "@/lib/painel/service-list";
import type { PainelInput, PainelView } from "@/lib/painel/view";
import { Icon } from "./icons";
import { Rel, Strip, Tag } from "./parts";
import "./operations.css";

type OpenDetail = (spec: OpenSpec, focusKey: string) => void;
const queueLabels = { outbox: "Saída", inbox: "Entrada", dead: "Dead letter" };

function Usage({ reading, kind }: { reading: ServiceReading; kind: "disk" | "cpu" | "ram" }) {
  if (reading.text === "—") return <><span aria-hidden="true">—</span><span className="sr-only">Sem leitura</span></>;
  return <>
    <span>{reading.text}</span>
    {reading.percent !== null && <span aria-hidden="true" className={`mon-meter mon-m-${kind}`}>
      <i style={{ width: `${Math.max(0, Math.min(100, reading.percent))}%` }} />
    </span>}
  </>;
}

function ServiceTable({ services, held, heading, onOpen }: { services: PanelServiceRow[]; held: boolean; heading: string; onOpen: OpenDetail }) {
  return <div className="mon-service-scroll" role="region" aria-labelledby={heading} tabIndex={0}>
    <table className="mon-service-table" aria-labelledby={heading}>
      <thead><tr>{["Nome", "Tipo", "Disco", "CPU", "RAM"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{services.map(service => {
        const tone = held ? "unknown" : service.status.tone;
        const icon = tone === "good" ? "circleCheck" : tone === "bad" || tone === "warn" ? "alert" : "history";
        const key = `svc-${service.key}`;
        return <tr key={service.key}>
          <th scope="row">
            <button type="button" className={`mon-service-name t-${tone}`} title={`${service.name} · ${service.status.label}`}
              aria-haspopup="dialog" data-key={key} onClick={() => onOpen({ kind: "service", id: service.key }, key)}>
              <Icon name={icon} /><span>{service.name}</span><span className="sr-only">, {service.status.label}</span>
            </button>
          </th>
          <td title={service.type}>{service.type}</td>
          {(["disk", "cpu", "ram"] as const).map(kind => <td key={kind}><Usage kind={kind} reading={service[kind]} /></td>)}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function Operations({ view, input, held, onOpen }: {
  view: PainelView; input: PainelInput; held: boolean; onOpen: OpenDetail;
}) {
  const servicesId = useId(), signalId = useId();
  const result = input.result;
  const stale = !!result?.stale || view.freshness.tooOld;
  const services = useMemo(() => result ? panelServiceRows(result.data, stale, view.nowMs) : [], [result, stale, view.nowMs]);
  const signal = view.signal;
  const pending = view.mode === "loading";
  const unavailable = !result && !pending;
  const emptyMessage = pending ? "Carregando leituras…" : unavailable ? "Não foi possível obter a leitura." : null;

  return <div className={`mon-operations${held ? " is-held" : ""}`}>
    <section className="mon-op-panel" aria-labelledby={servicesId}>
      <header className="mon-op-heading">
        <Icon name="server" /><h2 id={servicesId}>Disponibilidade de serviços</h2>
        {services.length > 0 && <span className="mon-op-count" aria-label={`${services.length} serviços`}>{number(services.length)}</span>}
      </header>
      {held && <p className="mon-op-note">Última leitura mantida</p>}
      {services.length ? <ServiceTable services={services} held={held} heading={servicesId} onOpen={onOpen} />
        : <p className="mon-op-empty">{emptyMessage ?? "Nenhum serviço selecionado para exibição."}</p>}
    </section>
    <section className="mon-op-panel" aria-labelledby={signalId}>
      <header className="mon-op-heading">
        <Icon name="exchange" /><h2 id={signalId}>Signal · fluxo de processamento</h2>
        {signal.available && <button className="mon-op-details" type="button" data-key="signal-flow-details"
          aria-label="Ver detalhes do fluxo do Signal" aria-haspopup="dialog" onClick={() => onOpen({ kind: "signal" }, "signal-flow-details")}><Icon name="chevR" /></button>}
      </header>
      {signal.available ? <div className="mon-flow-body">
        <div className="mon-flow-target">
          <strong>{signal.name}</strong>
          <Tag tone={held ? "unknown" : signal.stateTone}>{held ? "Última leitura mantida" : signal.label}</Tag>
        </div>
        <dl className="mon-flow-uptime"><dt>Uptime</dt><dd>{signal.uptime}</dd></dl>
        <Strip slots={signal.strip} origin="signal" big />
        <p className="mon-flow-caption"><span>Últimos {signal.strip.length} ciclos</span>{signal.checkedAt && <span>Leitura <Rel iso={signal.checkedAt} /></span>}</p>
        {signal.queues.length > 0 && <dl className="mon-flow-queues">{signal.queues.map(queue =>
          <div key={queue.id}><dt>{queueLabels[queue.id]}</dt><dd>{queue.valueText}</dd></div>
        )}</dl>}
      </div> : <p className="mon-op-empty">{emptyMessage ?? "Fluxo do Signal sem dados."}</p>}
    </section>
  </div>;
}
