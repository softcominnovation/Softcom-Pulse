"use client";

import { useEffect, useId, useRef } from "react";
import { number } from "@/lib/dashboard/format";
import { isCounted, isUnconfirmed, type PainelInput, type PainelView } from "@/lib/painel/view";
import { rowCounts, type Row } from "@/lib/painel/rows";
import { Icon, type MonitorIconName } from "./icons";
import { pollText, Rel } from "./parts";

const CIRC = 2 * Math.PI * 22;

export function countsText(c: { bad: number; warn: number }) {
  return [c.bad ? `${number(c.bad)} ${c.bad === 1 ? "crítico" : "críticos"}` : null, c.warn ? `${number(c.warn)} em atenção` : null].filter(Boolean).join(" · ");
}

/** Hora da última leitura boa: a do poll ou, sem ela, a da coleta. */
export function heldAt(input: PainelInput) { return input.poll.lastSuccessAt ?? input.result?.lastUpdated ?? null; }

function PhraseCounts({ c }: { c: { bad: number; warn: number } }) {
  return <>
    {c.bad > 0 && <span className="mon-cnt t-bad"><span className="mon-n">{number(c.bad)}</span> {c.bad === 1 ? "crítico" : "críticos"}</span>}
    {c.bad > 0 && c.warn > 0 && <> <span className="mon-sep" aria-hidden="true">·</span> </>}
    {c.warn > 0 && <span className="mon-cnt t-warn"><span className="mon-n">{number(c.warn)}</span> em atenção</span>}
  </>;
}

/** Frescor por origem: explica por que umas áreas seguem verdes com o Zabbix velho. */
function Origins({ view }: { view: PainelView }) {
  const stale = view.freshness.stale || view.freshness.tooOld || view.mode === "failed";
  return <span className="mon-origins">{view.freshness.sources.map(source => {
    const old = source.key === "zabbix" ? stale : view.mode === "failed";
    return <span key={source.key} className={old ? "is-old" : undefined}><b>{source.label}</b> {source.at ? <Rel iso={source.at} /> : source.key === "aplicacoes" ? `sem horário · ${source.every}` : "—"}</span>;
  })}</span>;
}

/** Pisca a borda do frescor a cada leitura nova (sem animação com movimento reduzido, via CSS). */
function useFlash(flash: number) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || flash === 0) return;
    el.classList.add("is-flash");
    const timer = window.setTimeout(() => el.classList.remove("is-flash"), 900);
    return () => { window.clearTimeout(timer); el.classList.remove("is-flash"); };
  }, [flash]);
  return ref;
}

function Fresh({ view, nc, secondsLeft, flash, onOpen }: { view: PainelView; nc: boolean; secondsLeft: number; flash: number; onOpen: () => void }) {
  const ref = useFlash(flash);
  const f = view.freshness, loading = view.mode === "loading";
  const total = Math.max(1, Math.round(f.refreshAfterMs / 1000));
  const offset = loading ? CIRC * 0.72 : CIRC * (1 - Math.min(secondsLeft, total) / total);
  return <button ref={ref} type="button" className={`mon-fresh t-${f.tone}${nc ? " is-nc" : ""}`} data-key="fresh" aria-haspopup="dialog" onClick={onOpen}>
    <span className={`mon-ring${loading ? " is-spin" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 52 52"><circle className="mon-ring-track" cx="26" cy="26" r="22" /><circle className="mon-ring-arc" cx="26" cy="26" r="22" strokeDasharray={CIRC.toFixed(2)} strokeDashoffset={offset.toFixed(2)} /></svg>
      <b>{loading ? "" : secondsLeft}</b>
    </span>
    <span className="mon-fresh-body">
      <span className="mon-fresh-label"><span className="mon-dot" />{f.label}</span>
      <span className="mon-fresh-text">{loading ? "Sem leitura ainda" : f.text}</span>
      <span className="mon-fresh-poll">{pollText(f.poll.text)}</span>
      <span className="sr-only">{loading ? "" : `Próxima consulta em ${secondsLeft} s.`}</span>
    </span>
    {!loading && <span className="mon-fresh-src">{f.sources.filter(source => source.key !== "zabbix").map(source => <span key={source.key}>
      <b>{source.label}</b> {source.at ? <Rel iso={source.at} /> : source.key === "aplicacoes" ? source.every : "—"}
    </span>)}</span>}
  </button>;
}

export function Hero({ view, input, rows, secondsLeft, flash, onOpenFresh }: { view: PainelView; input: PainelInput; rows: Row[]; secondsLeft: number; flash: number; onOpenFresh: () => void }) {
  const phraseId = useId();
  const vd = view.verdict, tone = vd.tone, mode = view.mode, nc = isUnconfirmed(view);
  const counted = isCounted(view), calm = mode === "ready" && tone === "good";
  let glyph: { icon: MonitorIconName; cls: string } = { icon: "hourglass", cls: "is-outline" };
  if (mode === "loading") glyph = { icon: "loader", cls: "is-outline is-spin" };
  else if (nc) glyph = { icon: mode === "failed" ? "wifiOff" : "history", cls: "is-nc" };
  else if (tone === "good") glyph = { icon: "check", cls: "" };
  else if (tone === "bad") glyph = { icon: "excl", cls: "is-oct is-pulse" };
  else if (tone === "warn") glyph = { icon: "excl", cls: "" };
  else if (mode === "ready") glyph = { icon: "history", cls: "is-outline" };

  const c = rowCounts(rows);
  const eyebrow = counted ? vd.title : nc ? "Não confirmado" : "Estado geral";
  const long = !counted && vd.title.length > 28;
  const at = heldAt(input);
  return <section className={`mon-hero t-${tone}${calm ? " is-calm" : ""}`} aria-labelledby={phraseId}>
    <div className={`mon-glyph ${glyph.cls}`} aria-hidden="true"><span className="mon-glyph-halo" /><span className="mon-glyph-core"><Icon name={glyph.icon} /></span></div>
    <div className="mon-hero-text">
      <p className="mon-eyebrow">{eyebrow}</p>
      <h2 className={`mon-phrase${long ? " is-long" : ""}`} id={phraseId}>{counted ? <PhraseCounts c={c} /> : vd.title}</h2>
      {!counted && <p className="mon-hero-sub">
        <span>{vd.subtitle}</span>
        {mode === "failed" && input.result && <span className="mon-hero-also">{input.poll.error || "Sem resposta do servidor"} · última leitura <Rel iso={at} /></span>}
        {nc && rows.length > 0 && <span className="mon-hero-also">Na última leitura: {countsText(c)}</span>}
      </p>}
      {!counted && nc && <Origins view={view} />}
    </div>
    <Fresh view={view} nc={nc} secondsLeft={secondsLeft} flash={flash} onOpen={onOpenFresh} />
  </section>;
}
