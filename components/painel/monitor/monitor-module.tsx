"use client";

import "./monitor.css";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import type { Overview, ReadResult } from "@/lib/monitoring/contracts";
import { api } from "@/lib/client/api";
import { requestCanceled } from "@/lib/client/request-canceled";
import { usePoll } from "@/components/dashboard/use-poll";
import { DEFAULT_REFRESH_AFTER_MS, isCounted, isUnconfirmed, toView, type PainelInput, type PollStatus, type Tone, type VerdictTone } from "@/lib/painel/view";
import { areas, demote, isHeld, reasons, rowCounts, rows as buildRows, type AreaKey, type OpenSpec } from "@/lib/painel/rows";
import { AreasStrip } from "./areas";
import { countsText, heldAt, Hero } from "./hero";
import { Issues } from "./issues";
import { Operations } from "./operations";
import { NextPollContext, NowContext } from "./parts";
import { DetailSheet, sheetContent } from "./sheet";

export type MonitorStatus = { tone: VerdictTone; unconfirmed: boolean; label: string };

/** Sem toque por 2 min, a tela volta ao resumo (fecha a folha, recolhe a área, rola ao topo). */
const IDLE_MS = 120_000;
const POLL_MESSAGE = "Não foi possível atualizar o monitoramento. A última leitura permanece identificada na tela.";
const overviewDelay = (result: ReadResult<Overview>) => result.refreshAfterMs;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Colunas da faixa de áreas (iguais às do CSS), para abrir o painel logo abaixo da linha tocada.
const COLUMN_QUERIES: Array<[string, number]> = [["(max-width: 600px)", 2], ["(max-width: 899px)", 3]];
function subscribeColumns(callback: () => void) {
  const lists = COLUMN_QUERIES.map(([query]) => window.matchMedia(query));
  for (const list of lists) list.addEventListener("change", callback);
  return () => { for (const list of lists) list.removeEventListener("change", callback); };
}
function columnsSnapshot() {
  for (const [query, columns] of COLUMN_QUERIES) if (window.matchMedia(query).matches) return columns;
  return 6;
}
const columnsServer = () => 6;

class InvalidOverviewError extends Error {}

/** Formato mínimo que a tela lê; o resto é tolerado como ausente pelo view model. */
function isOverviewResult(value: unknown): value is ReadResult<Overview> {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<ReadResult<Overview>>;
  const data = result.data as Partial<Overview> | undefined;
  return !!data && typeof data === "object" && Array.isArray(data.blocks) && Number.isFinite(result.refreshAfterMs)
    && !!data.summary && typeof data.summary === "object" && Array.isArray(data.problems)
    && !!data.asgardSummary && Array.isArray(data.asgardSummary.vms);
}

function failureText(error: unknown) {
  if (error instanceof InvalidOverviewError) return "Resposta inválida do servidor";
  if (isAxiosError(error)) return error.response ? `Servidor respondeu com erro ${error.response.status}` : "Sem resposta do servidor";
  return "Resposta inválida do servidor";
}

type PollMeta = { lastAttemptAt: string | null; lastSuccessAt: string | null; error: string | null; intervalMs: number; nextAt: number | null; flash: number };
type SheetState = { spec: OpenSpec; key: string | null; closing: boolean; dragged: boolean };

/**
 * Módulo Monitoramento do painel pessoal (tablet).
 * Fica sempre montado (o shell esconde com `hidden`): o poll segue e `onStatus` mantém o ponto da aba
 * em dia mesmo com outra aba aberta. Lê GET /dashboard/overview no ritmo de `refreshAfterMs`, só com a página visível.
 */
export function MonitorModule({ active, onStatus }: { active: boolean; onStatus?: (status: MonitorStatus) => void }) {
  const headingId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const lastInput = useRef(0);
  const focusAfterClose = useRef<string | null>(null);
  const [now, setNow] = useState(0);
  const [meta, setMeta] = useState<PollMeta>({ lastAttemptAt: null, lastSuccessAt: null, error: null, intervalMs: DEFAULT_REFRESH_AFTER_MS, nextAt: null, flash: 0 });
  const [chip, setChip] = useState<AreaKey | null>(null);
  const [animatePanel, setAnimatePanel] = useState(false);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [wasActive, setWasActive] = useState(active);
  const columns = useSyncExternalStore(subscribeColumns, columnsSnapshot, columnsServer);

  // Aba escondida: a folha modal não pode ficar aberta (deixaria a página inerte sem nada visível).
  if (wasActive !== active) {
    setWasActive(active);
    // Com a folha aberta, focusAfterClose já está vazio: só finishClose o preenche, ao fechar.
    if (!active && sheet) setSheet(null);
  }

  const load = useCallback(async (signal: AbortSignal) => {
    const startedAt = new Date().toISOString();
    try {
      const response = await api.get<unknown>("/dashboard/overview", { signal, params: { view: "painel" } });
      const result = response.data;
      if (!isOverviewResult(result)) throw new InvalidOverviewError("Invalid overview");
      const finishedAt = Date.now(), intervalMs = Math.max(1000, result.refreshAfterMs);
      setMeta(previous => ({ lastAttemptAt: startedAt, lastSuccessAt: new Date(finishedAt).toISOString(), error: null, intervalMs, nextAt: finishedAt + intervalMs, flash: previous.flash + 1 }));
      return result;
    } catch (error) {
      if (!signal.aborted && !requestCanceled(error)) {
        const text = failureText(error);
        setMeta(previous => ({ ...previous, lastAttemptAt: startedAt, error: text, nextAt: Date.now() + previous.intervalMs }));
      }
      throw error;
    }
  }, []);
  const overview = usePoll("painel:overview", load, overviewDelay, POLL_MESSAGE, true);

  const status: PollStatus = overview.failed ? "failed" : overview.loading && !overview.data ? "loading" : "ok";
  const input = useMemo<PainelInput>(() => ({
    poll: { status, lastAttemptAt: meta.lastAttemptAt, lastSuccessAt: meta.lastSuccessAt, error: meta.error },
    result: overview.data,
  }), [status, meta.lastAttemptAt, meta.lastSuccessAt, meta.error, overview.data]);
  const view = useMemo(() => toView(input, now), [input, now]);
  const rowList = useMemo(() => buildRows(view, input), [view, input]);
  const areaList = useMemo(() => view.mode === "loading" ? [] : areas(view, input), [view, input]);
  const reasonsCount = useMemo(() => reasons(view, input).length, [view, input]);
  const held = isHeld(view, input);
  const d = useCallback((tone: Tone) => demote(tone, held), [held]);
  const lastGood = heldAt(input);

  // ── Estado para a aba (o ponto colorido do shell) ──
  const verdictTone = view.verdict.tone, unconfirmed = isUnconfirmed(view), label = view.verdict.title;
  const emitStatus = useEffectEvent((next: MonitorStatus) => { onStatus?.(next); });
  useEffect(() => { emitStatus({ tone: verdictTone, unconfirmed, label }); }, [verdictTone, unconfirmed, label]);

  // ── Folha de detalhe ──
  const openSheet = useCallback((spec: OpenSpec, key: string | null) => { setSheet({ spec, key, closing: false, dragged: false }); }, []);
  const requestClose = useCallback((options?: { drag?: boolean }) => {
    setSheet(current => current && !current.closing ? { ...current, closing: true, dragged: !!options?.drag } : current);
  }, []);
  const finishClose = useCallback((key: string | null) => { focusAfterClose.current = key; setSheet(null); }, []);
  const content = sheet ? sheetContent(sheet.spec, { view, input, rows: rowList, held, d, now }) : null;
  // O item sumiu da leitura (por exemplo, o problema foi resolvido): fecha sem animação.
  if (sheet && !content) setSheet(null);

  const sheetOpen = !!sheet;
  useEffect(() => {
    if (sheetOpen) return;
    const key = focusAfterClose.current;
    focusAfterClose.current = null;
    if (!key) return;
    rootRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }, [sheetOpen]);

  // ── Área aberta no lugar ──
  const toggleChip = useCallback((key: AreaKey) => {
    const next = chip === key ? null : key;
    setChip(next);
    setAnimatePanel(!!next && !reducedMotion());
    requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      root.querySelector<HTMLElement>(`[data-key="area-${key}"]`)?.focus({ preventScroll: true });
      if (next) root.querySelector(`#mon-panel-${next}`)?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    });
  }, [chip]);
  const panelAnimated = useCallback(() => setAnimatePanel(false), []);

  // ── Relógio da tela e volta ao resumo ──
  const onTick = useEffectEvent(() => {
    const time = Date.now();
    setNow(time);
    if (!active || time - lastInput.current <= IDLE_MS) return;
    lastInput.current = time;
    let changed = false;
    if (sheet) { focusAfterClose.current = null; setSheet(null); changed = true; }
    if (chip) { setChip(null); setAnimatePanel(false); changed = true; }
    if (window.scrollY > 0) { window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }); changed = true; }
    const focused = document.activeElement;
    if (changed && focused instanceof HTMLElement && focused !== document.body) focused.blur();
  });
  useEffect(() => {
    const first = setTimeout(() => onTick(), 0);
    const timer = setInterval(() => onTick(), active ? 1000 : 5000);
    const visible = () => { if (!document.hidden) onTick(); };
    document.addEventListener("visibilitychange", visible);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [active]);
  useEffect(() => {
    lastInput.current = Date.now();
    const mark = () => { lastInput.current = Date.now(); };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) document.addEventListener(name, mark, { capture: true, passive: true });
    return () => { for (const name of events) document.removeEventListener(name, mark, { capture: true }); };
  }, []);

  const loading = view.mode === "loading";
  const secondsLeft = meta.nextAt && now ? Math.max(0, Math.ceil((meta.nextAt - now) / 1000)) : 0;
  const announce = `Estado geral: ${view.verdict.title}${isCounted(view) ? `. ${countsText(rowCounts(rowList))}` : ""}.`;

  return <NowContext value={now}>
    <NextPollContext value={loading || !meta.nextAt ? "—" : `em ${secondsLeft} s`}>
      <div ref={rootRef} className="mon">
        <div className={`mon-glow t-${verdictTone}${unconfirmed ? " is-off" : ""}`} aria-hidden="true" />
        <div className="mon-body">
          <h1 className="sr-only" id={headingId}>Monitoramento · Softcom Pulse</h1>
          <Hero view={view} input={input} rows={rowList} secondsLeft={secondsLeft} flash={meta.flash} onOpenFresh={() => openSheet({ kind: "fresh" }, "fresh")} />
          <AreasStrip view={view} input={input} list={areaList} held={held} heldAt={lastGood} chip={chip} columns={columns}
            d={d} now={now} animate={animatePanel} onToggle={toggleChip} onOpen={openSheet} onAnimated={panelAnimated} />
          <Operations view={view} input={input} held={held} active={active && !sheetOpen} onOpen={openSheet} />
          <Issues view={view} rows={rowList} reasonsCount={reasonsCount} held={held} heldAt={lastGood} onOpen={openSheet} />
          <p className="mon-foot">Monitoramento · overview do Pulse · nova consulta a cada {Math.round(view.freshness.refreshAfterMs / 1000)} s enquanto a tela está visível.</p>
        </div>
        {sheet && content && <DetailSheet content={content} held={held} zabbixStale={!!input.result?.stale} closing={sheet.closing} dragged={sheet.dragged}
          reducedMotion={reducedMotion} onRequestClose={requestClose} onClosed={() => finishClose(sheet.key)} />}
        <div className="sr-only" aria-live="polite">{announce}</div>
      </div>
    </NextPollContext>
  </NowContext>;
}
