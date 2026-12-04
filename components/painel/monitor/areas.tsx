"use client";

import { Fragment, useId, type ReactNode } from "react";
import { number } from "@/lib/dashboard/format";
import { emptyTexts, SOURCE_INTERVAL_TEXT, STRIP_LENGTH, type PainelInput, type PainelView } from "@/lib/painel/view";
import { vmsFooter, type Area, type AreaKey } from "@/lib/painel/rows";
import { AppsList, AsgardDetail, ProblemsList, ResourcesList, SignalDetail, VpsList, type OpenHandler } from "./details";
import { Icon } from "./icons";
import { Legend, PartsView, Rel, Rich, type Demote } from "./parts";

type PanelProps = { area: Area; view: PainelView; input: PainelInput; d: Demote; now: number; animate: boolean; onToggle: (key: AreaKey) => void; onOpen: OpenHandler; onAnimated: () => void };

/** Painel aberto no lugar, logo abaixo da linha da área tocada. */
function AreaPanel({ area, view, input, d, now, animate, onToggle, onOpen, onAnimated }: PanelProps) {
  const titleId = useId();
  const zStale = !!input.result?.stale;   // com o Zabbix velho, a contagem é só a última leitura
  let title = area.label, summary = "", body: ReactNode = null;
  if (area.key === "apps") {
    const a = view.apps;
    title = "Aplicações";
    summary = `${a.headline}${a.paused ? ` · ${a.paused} ${a.paused === 1 ? "pausada" : "pausadas"}` : ""} · faixa: últimos ${STRIP_LENGTH} ciclos (≈ ${STRIP_LENGTH} min)`;
    body = <><AppsList view={view} d={d} onOpen={onOpen} />{a.items.length > 0 && <Legend origin="probe" />}</>;
  } else if (area.key === "recursos") {
    title = "Recursos críticos";
    summary = `${zStale ? "Última leitura do Zabbix · afetados: " : "Afetados no Zabbix: "}${view.summary.criticalAffectedText}`;
    body = <ResourcesList view={view} d={d} onOpen={onOpen} />;
  } else if (area.key === "asgard") {
    const g = view.asgard;
    title = g.available ? g.name : "ASGARD";
    summary = vmsFooter(g) ?? g.emptyText ?? emptyTexts.asgard;
    body = <AsgardDetail view={view} input={input} d={d} focus={null} now={now} />;
  } else if (area.key === "signal") {
    const s = view.signal;
    title = s.available && s.name ? s.name : "Signal";
    summary = s.available ? `${s.description ? `${s.description} · ` : ""}consulta ${SOURCE_INTERVAL_TEXT}` : s.emptyText ?? emptyTexts.signal;
    body = <SignalDetail view={view} d={d} />;
  } else if (area.key === "vps") {
    title = "VPS";
    summary = `Consulta ${SOURCE_INTERVAL_TEXT} · disponibilidade nos últimos ${STRIP_LENGTH} ciclos`;
    body = <><VpsList view={view} d={d} onOpen={onOpen} />{view.vps.length > 0 && <Legend origin="vps" />}</>;
  } else {
    const pm = view.problemsMeta;
    title = "Problemas do Zabbix";
    summary = pm.total == null ? pm.emptyText || "Sem dados da origem"
      : `${zStale ? "Última leitura do Zabbix · " : ""}Problemas ativos: ${number(pm.total)} · recursos críticos afetados: ${pm.criticalAffectedText}`;
    body = <ProblemsList view={view} d={d} onOpen={onOpen} />;
  }
  return <div className={`mon-area-panel t-${area.tone}${animate ? " is-enter" : ""}`} id={`mon-panel-${area.key}`} role="region" aria-labelledby={titleId} onAnimationEnd={onAnimated}>
    <div className="mon-cp-head">
      <span className="mon-ico"><Icon name={area.icon} /></span>
      <div><h3 id={titleId}>{title}</h3><p><Rich text={summary} /></p></div>
      <button type="button" className="mon-cp-collapse" data-key="cp-collapse" onClick={() => onToggle(area.key)}>Recolher<Icon name="chevD" /></button>
    </div>
    {body}
  </div>;
}

function AreaTile({ area, open, onToggle }: { area: Area; open: boolean; onToggle: (key: AreaKey) => void }) {
  return <button type="button" className={`mon-area t-${area.tone}${area.old ? " is-old" : ""}`} data-key={`area-${area.key}`}
    aria-expanded={open} aria-controls={open ? `mon-panel-${area.key}` : undefined} onClick={() => onToggle(area.key)}>
    <span className="mon-area-l"><Icon name={area.icon} />{area.label}</span>
    <span className="mon-area-n">
      <span className="mon-area-v"><PartsView parts={area.n} />{area.of ? <span className="mon-of">/{area.of}</span> : null}</span>
      {area.unit ? <span className="mon-area-u">{area.unit}</span> : null}
    </span>
    <span className="mon-area-s"><Rich text={area.sub} /></span>
    <Icon name="chevD" className="mon-area-chev" />
  </button>;
}

type StripProps = {
  view: PainelView; input: PainelInput; list: Area[]; held: boolean; heldAt: string | null; chip: AreaKey | null; columns: number;
  d: Demote; now: number; animate: boolean; onToggle: (key: AreaKey) => void; onOpen: OpenHandler; onAnimated: () => void;
};

/** Faixa fixa das 6 áreas (sempre na mesma ordem); a tocada abre o painel abaixo da própria linha. */
export function AreasStrip({ view, input, list, held, heldAt, chip, columns, d, now, animate, onToggle, onOpen, onAnimated }: StripProps) {
  const headingId = useId();
  if (view.mode === "loading") {
    return <section aria-hidden="true"><div className="mon-areas">{Array.from({ length: 6 }, (_, index) => <div key={index} className="mon-sk mon-sk-area" />)}</div></section>;
  }
  const index = chip ? list.findIndex(area => area.key === chip) : -1;
  const after = index < 0 ? -1 : Math.min(list.length - 1, Math.floor(index / columns) * columns + columns - 1);
  const current = index < 0 ? null : list[index];
  return <section className={held ? "is-held" : undefined} aria-labelledby={headingId}>
    <h2 className="sr-only" id={headingId}>Áreas monitoradas · toque para abrir</h2>
    {held && <p className="mon-areas-head"><Icon name="history" />{heldAt ? <span>Última leitura mantida · <Rel iso={heldAt} /></span> : null}</p>}
    <div className="mon-areas">
      {list.map((area, position) => <Fragment key={area.key}>
        <AreaTile area={area} open={chip === area.key} onToggle={onToggle} />
        {current && position === after && <AreaPanel key={`panel-${current.key}`} area={current} view={view} input={input} d={d} now={now} animate={animate} onToggle={onToggle} onOpen={onOpen} onAnimated={onAnimated} />}
      </Fragment>)}
    </div>
  </section>;
}
