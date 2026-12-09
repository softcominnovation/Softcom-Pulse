import { useId, useMemo } from "react";
import { number } from "@/lib/dashboard/format";
import type { OpenSpec } from "@/lib/painel/rows";
import { panelServiceRows, type PanelServiceRow, type ServiceReading } from "@/lib/painel/service-list";
import type { PainelInput, PainelView } from "@/lib/painel/view";
import { Icon } from "./icons";
import { FlowTabs } from "./flow-tabs";
import "./operations.css";

type OpenDetail = (spec: OpenSpec, focusKey: string) => void;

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

export function Operations({ view, input, held, active, onOpen }: {
  view: PainelView; input: PainelInput; held: boolean; active: boolean; onOpen: OpenDetail;
}) {
  const servicesId = useId();
  const result = input.result;
  const stale = !!result?.stale || view.freshness.tooOld;
  const services = useMemo(() => result ? panelServiceRows(result.data, stale, view.nowMs) : [], [result, stale, view.nowMs]);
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
    <FlowTabs view={view} probes={result?.data.externalServices ?? []} active={active} held={held} emptyMessage={emptyMessage} onOpen={onOpen} />
  </div>;
}
