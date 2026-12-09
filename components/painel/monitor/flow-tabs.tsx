import { useEffect, useEffectEvent, useId, useState, type KeyboardEvent } from "react";
import type { ProbeCard } from "@/lib/monitoring/contracts";
import type { OpenSpec } from "@/lib/painel/rows";
import type { PainelView } from "@/lib/painel/view";
import { Icon } from "./icons";
import { Rel, Strip, Tag } from "./parts";

const intervalMs = 5_000;
const signalTab = { id: "signal", name: "Signal" };
const queueLabels = { outbox: "Saída", inbox: "Entrada", dead: "Dead letter" };

type Props = {
  view: PainelView;
  probes: ProbeCard[];
  active: boolean;
  held: boolean;
  emptyMessage: string | null;
  onOpen: (spec: OpenSpec, focusKey: string) => void;
};

export function FlowTabs({ view, probes, active, held, emptyMessage, onOpen }: Props) {
  const prefix = useId();
  const [selectedId, select] = useState(signalTab.id);
  const [paused, setPaused] = useState(false);
  const tabs = [signalTab, ...probes.map(probe => ({ id: probe.id, name: probe.displayName }))];
  const multiple = tabs.length > 1;
  const index = tabs.findIndex(tab => tab.id === selectedId);
  if (index === -1) select(signalTab.id);
  const current = tabs[Math.max(0, index)];
  const app = view.apps.items.find(item => item.id === current.id);
  const signal = view.signal;

  const advance = useEffectEvent(() => select(tabs[(index + 1) % tabs.length].id));
  useEffect(() => {
    if (!active || paused || !multiple) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(advance, intervalMs);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, paused, multiple, selectedId]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, position: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (position + 1) % tabs.length; break;
      case "ArrowLeft": next = (position + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setPaused(true);
    select(tabs[next].id);
    document.getElementById(`${prefix}-tab-${tabs[next].id}`)?.focus();
  }

  const detailKey = app ? `flow-app-${app.id}-details` : "signal-flow-details";
  const slots = app?.strip ?? signal.strip;
  const pauseLabel = paused ? "Retomar alternância" : "Pausar alternância";

  const content = <>
    <header className="mon-op-heading">
      <Icon name={app ? "world" : "exchange"} />
      <h2>{app?.name ?? "Signal · fluxo de processamento"}</h2>
      {(app || signal.available) && <button className="mon-op-details" type="button" data-key={detailKey}
        aria-label={app ? `Ver detalhes de ${app.name}` : "Ver detalhes do fluxo do Signal"} aria-haspopup="dialog"
        onClick={() => onOpen(app ? { kind: "app", id: app.id } : { kind: "signal" }, detailKey)}>
        <Icon name="chevR" />
      </button>}
    </header>
    {app || signal.available ? <div className="mon-flow-body">
      <div className="mon-flow-target">
        <strong>{app ? app.serviceType : signal.name}</strong>
        <Tag tone={held ? "unknown" : app?.tone ?? signal.stateTone}>{held ? "Última leitura mantida" : app?.label ?? signal.label}</Tag>
      </div>
      <dl className="mon-flow-uptime"><dt>{app ? `Uptime · ${app.uptimeWindow}` : "Uptime"}</dt><dd>{app?.uptime ?? signal.uptime}</dd></dl>
      <Strip slots={slots} origin={app ? "probe" : "signal"} big />
      <p className="mon-flow-caption"><span>Últimos {slots.length} ciclos</span>
        {!app && signal.checkedAt && <span>Leitura <Rel iso={signal.checkedAt} /></span>}
      </p>
      {app ? <dl className="mon-flow-queues"><div><dt>Latência</dt><dd>{app.latency}</dd></div></dl>
        : signal.queues.length > 0 && <dl className="mon-flow-queues">{signal.queues.map(queue =>
          <div key={queue.id}><dt>{queueLabels[queue.id]}</dt><dd>{queue.valueText}</dd></div>
        )}</dl>}
    </div> : <p className="mon-op-empty">{emptyMessage ?? "Fluxo do Signal sem dados."}</p>}
  </>;

  return <section className="mon-op-panel mon-flow-panel" aria-label="Signal e aplicações em destaque"
    onFocus={event => { if (event.target.matches("[role=tab]:focus-visible, .mon-op-details:focus-visible")) setPaused(true); }}>
    {multiple ? <>
      <div className="mon-flow-controls">
        <div className="mon-flow-tabs" role="tablist" aria-label="Destaques do monitor">
          {tabs.map((tab, i) => <button key={tab.id} type="button" role="tab" id={`${prefix}-tab-${tab.id}`}
            aria-selected={tab.id === current.id} aria-controls={`${prefix}-panel-${tab.id}`}
            tabIndex={tab.id === current.id ? 0 : -1} title={tab.name}
            onClick={() => select(tab.id)} onKeyDown={event => navigate(event, i)}>{tab.name}</button>)}
        </div>
        <button type="button" className="mon-flow-pause" aria-label={pauseLabel} title={pauseLabel} onClick={() => setPaused(value => !value)}>
          <Icon name={paused ? "play" : "pause"} />
        </button>
      </div>
      {tabs.map(tab => <div key={tab.id} id={`${prefix}-panel-${tab.id}`} role="tabpanel"
        aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={tab.id !== current.id}>
        {tab.id === current.id && content}
      </div>)}
    </> : content}
  </section>;
}
