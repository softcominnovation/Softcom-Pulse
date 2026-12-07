"use client";

import { createContext, Fragment, useContext, type ReactNode } from "react";
import { relativeTime, type MetricView, type Tone } from "@/lib/painel/view";
import { sinceParts, type Part } from "@/lib/painel/rows";

/** Relógio da tela: um único `now` por segundo para tudo o que é relativo. */
export const NowContext = createContext(0);
export function useNow() { return useContext(NowContext); }
/** "em 12 s" até a próxima consulta ao overview ("—" sem previsão). */
export const NextPollContext = createContext("—");
export function useNextPoll() { return useContext(NextPollContext); }

/** Tom já rebaixado pela leitura mantida (dado velho nunca aparece verde). */
export type Demote = (tone: Tone) => Tone;

const NOWRAP = /(\d[\d.,]*\s?(?:min|ms|s|h|dias?|%)(?:\s\d+\s?s)?)(?![\wÀ-ú])/g;
function keepTogether(text: string) {
  return text
    .replace(/há (\d)/g, "há $1")
    // a linha só quebra depois do "·": o número fica com a palavra seguinte ("2 em atenção", "Zabbix: 1")
    .replace(/ · /g, " · ")
    .replace(/(\d[\d.,]*) (?=[^\s\d·])/g, "$1 ")
    .replace(/(\s)em atenção/g, "$1em atenção")
    .replace(/(\S:) (\d)/g, "$1 $2");
}
/** Texto com "há" preso ao número e durações sem quebra ("3 min 4 s", "2.730 ms", "91,3%"). */
export function Rich({ text }: { text: string | null | undefined }) {
  const source = String(text ?? "");
  const pieces = source.split(NOWRAP);
  return <>{pieces.map((piece, index) => index % 2 === 1
    ? <span className="nw" key={index}>{keepTogether(piece)}</span>
    : <Fragment key={index}>{keepTogether(piece)}</Fragment>)}</>;
}

/** Tempo relativo vivo ("há 18 s"). */
export function Rel({ iso }: { iso: string | null | undefined }) {
  const now = useNow();
  if (!iso) return <>—</>;
  return <time dateTime={iso}>{relativeTime(iso, now) ?? "—"}</time>;
}

export function PartsView({ parts }: { parts: Part[] }) {
  return <>{parts.map((part, index) => <Fragment key={index}>{part.v}{part.u ? <small>{part.u}</small> : null}</Fragment>)}</>;
}

/** Tempo em aberto em partes grandes ("18 min"). */
export function Since({ iso }: { iso: string }) {
  const now = useNow();
  return <PartsView parts={sinceParts(iso, now)} />;
}

export function Tag({ tone, solid, children }: { tone: Tone; solid?: boolean; children: ReactNode }) {
  return <span className={`mon-tag t-${tone}${solid ? " is-solid" : ""}`}>{children}</span>;
}

export type StripOrigin = "probe" | "signal" | "vps";
const LEGEND: Record<StripOrigin, Array<[Tone | "empty", string]>> = {
  probe: [["good", "Disponível"], ["warn", "Lento ou falha na consulta"], ["bad", "Indisponível"], ["unknown", "Sem dados"], ["empty", "Sem registro"]],
  signal: [["good", "Disponível"], ["warn", "Atenção"], ["bad", "Indisponível"], ["unknown", "Sem dados"], ["empty", "Sem registro"]],
  vps: [["good", "Disponível"], ["warn", "Lento"], ["bad", "Falha"], ["empty", "Sem registro"]],
};

export function Legend({ origin }: { origin: StripOrigin }) {
  return <p className="mon-legend">{LEGEND[origin].map(([tone, label]) => <span key={tone}><i className={tone === "empty" ? undefined : `s-${tone}`} />{label}</span>)}</p>;
}

/** Faixa de presença: 40 posições alinhadas à esquerda (probe-strip.tsx); cada origem com seu mapa. */
export function Strip({ slots, origin, big }: { slots: Array<Tone | null>; origin: StripOrigin; big?: boolean }) {
  const counts = new Map<string, number>();
  for (const slot of slots) counts.set(slot ?? "empty", (counts.get(slot ?? "empty") ?? 0) + 1);
  const names = new Map(LEGEND[origin]);
  const label = counts.get("empty") === slots.length
    ? `Faixa vazia: sem registro nos últimos ${slots.length} ciclos`
    : `Últimos ${slots.length} ciclos: ${[...counts.entries()].map(([key, n]) => `${n} ${(names.get(key as Tone | "empty") ?? key).toLowerCase()}`).join(", ")}`;
  return <span className={`mon-strip${big ? " is-big" : ""}`} role="img" aria-label={label}>
    {slots.map((slot, index) => <i key={index} className={slot ? `s-${slot}` : undefined} />)}
  </span>;
}

export function Fact({ label, children, num }: { label: string; children: ReactNode; num?: boolean }) {
  return <div><dt>{label}</dt><dd className={num ? "num" : undefined}>{children}</dd></div>;
}

/** Valor de métrica: sem leitura válida mostra "—" (ou o último valor quando é só velho). */
export function metricText(m: Pick<MetricView, "valid" | "old" | "text">) { return m.valid ? m.text : (m.old && m.text !== "Sem dados" ? m.text : "—"); }

export type TileMetric = Pick<MetricView, "valid" | "old" | "text" | "note" | "meter" | "tone">;
/** Medidor: a cor da barra identifica a métrica; a gravidade fica no número. */
export function Tile({ label, kind, metric, extraNote }: { label: string; kind: "cpu" | "ram" | "disk"; metric: TileMetric; extraNote?: string | null }) {
  const tone = metric.valid ? (metric.tone ?? "none") : "unknown";
  return <div className="mon-tile">
    <span className="mon-tile-l"><i className={`mon-sw mon-sw-${kind}`} />{label}</span>
    <span className={`mon-tile-v num mon-tv-${tone}`}>{metricText(metric)}</span>
    <span className={`mon-meter mon-m-${kind}`}>{metric.meter != null && <i style={{ width: `${metric.meter}%` }} />}</span>
    <span className="mon-tile-n">{(extraNote ? `${extraNote} · ` : "") + (metric.old && !metric.valid ? "Dado desatualizado" : metric.note)}</span>
  </div>;
}

/** Medidor de leitura simples (VPS: porcentagem sem qualidade de amostra). */
export function RawTile({ label, kind, value, text }: { label: string; kind: "cpu" | "ram" | "disk"; value: number | null; text: string }) {
  return <Tile label={label} kind={kind} metric={{
    valid: value != null, old: false, text, note: value == null ? "Sem dados da origem" : "Leitura da última consulta",
    meter: value == null ? null : Math.max(0, Math.min(100, value)), tone: null,
  }} />;
}

/** "No ar em 24 h", mas "Disponível nos últimos 40 ciclos". */
export function inWindow(window: string) { return /^últimos/.test(window) ? `nos ${window}` : `em ${window}`; }
/** "Consulta agora" num botão parece um comando: vira "Última consulta agora". */
export function pollText(text: string) { return text.replace(/^Consulta /, "Última consulta "); }
