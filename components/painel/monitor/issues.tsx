"use client";

import { useId, type ReactNode } from "react";
import { number } from "@/lib/dashboard/format";
import { quiet, type ReasonPart, type Row, type RowMetric } from "@/lib/painel/rows";
import type { PainelView } from "@/lib/painel/view";
import type { OpenHandler } from "./details";
import { Icon } from "./icons";
import { PartsView, Rel, Rich, Since, Tag } from "./parts";

function MetricCell({ metric }: { metric: RowMetric | null }) {
  if (!metric) return <span />;
  return <span className="mon-metric">
    <span className="mon-mv num">{metric.since !== undefined ? <Since iso={metric.since} /> : <PartsView parts={metric.parts} />}</span>
    <span className="mon-mc">{metric.cap}</span>
  </span>;
}

export function PartLine({ part }: { part: ReasonPart }) {
  return <span className="mon-line">
    {part.tag
      ? <><Tag tone={part.tag.tone} solid={part.tag.solid}>{part.tag.text}</Tag> <Rich text={part.text} /></>
      : <span className={`mon-state t-${part.stateTone ?? part.tone}`}><Rich text={part.text} /></span>}
    {part.proposal && <> <span className="mon-prop">limite do painel</span></>}
  </span>;
}

function IssueRow({ row, onOpen }: { row: Row; onOpen: OpenHandler }) {
  return <li>
    <button type="button" className={`mon-issue t-${row.tone}${row.stale ? " is-old" : ""}`} data-key={row.key} aria-haspopup="dialog" onClick={() => onOpen(row.open, row.key)}>
      <span className="mon-ico"><Icon name={row.obj.icon} /></span>
      <span className="mon-txt">
        <span className="mon-meta">{row.obj.meta}{row.stale ? " · última leitura" : ""}</span>
        <span className="mon-name">{row.obj.name}</span>
        {row.parts.map((part, index) => <PartLine key={index} part={part} />)}
      </span>
      <MetricCell metric={row.metric} />
      <Icon name="chevR" className="mon-chev" />
    </button>
  </li>;
}

function Group({ tone, title, items, extra, onOpen }: { tone: "bad" | "warn"; title: string; items: Row[]; extra: ReactNode; onOpen: OpenHandler }) {
  const headingId = useId();
  if (!items.length) return null;
  return <section className={`mon-group t-${tone}`} aria-labelledby={headingId}>
    <h2 className="mon-group-h" id={headingId}><span className="mon-dot" aria-hidden="true" />{title} <span className="mon-gn">{number(items.length)}</span>{extra}</h2>
    <ul className="mon-issue-grid">{items.map(row => <IssueRow key={row.key} row={row} onOpen={onOpen} />)}</ul>
  </section>;
}

/** O que está errado: uma linha por objeto, em Crítico e Atenção. */
export function Issues({ view, rows, reasonsCount, held, heldAt, onOpen }: { view: PainelView; rows: Row[]; reasonsCount: number; held: boolean; heldAt: string | null; onOpen: OpenHandler }) {
  if (view.mode === "loading") return <div className="mon-sk-grid" aria-hidden="true"><div className="mon-sk mon-sk-row" /><div className="mon-sk mon-sk-row" /></div>;
  if (!rows.length) {
    const text = quiet(view, rows);
    const tone = view.mode === "ready" && view.verdict.tone === "good" ? "good" : "unknown";
    return text ? <p className={`mon-quiet t-${tone}`}><Icon name={tone === "good" ? "circleCheck" : "history"} />{text}</p> : null;
  }
  const link = <button type="button" className="mon-link-btn" data-key="reasons" aria-haspopup="dialog" onClick={() => onOpen({ kind: "reasons" }, "reasons")}>
    <b>{number(reasonsCount)}</b> {reasonsCount === 1 ? "motivo" : "motivos"} em <b>{number(rows.length)}</b> {rows.length === 1 ? "item" : "itens"}<Icon name="chevR" />
  </button>;
  const stamp = held && heldAt ? <span className="mon-stamp"><span>Última leitura mantida · <Rel iso={heldAt} /></span></span> : null;
  const bad = rows.filter(row => row.tone === "bad"), warn = rows.filter(row => row.tone === "warn");
  // Com os dois grupos, na paisagem eles ficam lado a lado: Crítico e Atenção entram juntos na dobra.
  const split = bad.length > 0 && warn.length > 0;
  return <div className={`mon-issues${split ? " is-split" : ""}`}>
    <Group tone="bad" title="Crítico" items={bad} extra={<>{stamp}{link}</>} onOpen={onOpen} />
    <Group tone="warn" title="Atenção" items={warn} extra={bad.length ? null : <>{stamp}{link}</>} onOpen={onOpen} />
  </div>;
}
