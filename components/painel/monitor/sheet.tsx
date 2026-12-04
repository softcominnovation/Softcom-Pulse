"use client";

import { useEffect, useId, useRef, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { number } from "@/lib/dashboard/format";
import {
  CERT_WARN_DAYS, FRESHNESS_MAX_FACTOR, HOST_LOAD_BAD_PERCENT, STRIP_LENGTH, type PainelInput, type PainelView,
} from "@/lib/painel/view";
import { panelServiceRows } from "@/lib/painel/service-list";
import { RES_TYPES, trailingBad, type OpenSpec, type PartSource, type Row } from "@/lib/painel/rows";
import { AsgardDetail, ProblemBlock, ResourcesList, SignalDetail, VmBlock } from "./details";
import { Icon } from "./icons";
import { Fact, inWindow, Legend, pollText, RawTile, Rel, Rich, Strip, Tag, Tile, useNextPoll, type Demote } from "./parts";

export type SheetContent = { eyebrow: string; title: string; tags: ReactNode; body: ReactNode; zabbix: boolean };
export type SheetContext = { view: PainelView; input: PainelInput; rows: Row[]; held: boolean; d: Demote; now: number };

const SRC: Record<PartSource, string> = {
  aplicacoes: "Aplicação", certificados: "Certificado TLS", recursos: "Recurso crítico", zabbix: "Problema do Zabbix", asgard: "ASGARD", signal: "Signal", vps: "VPS",
};

function FailNote({ strip }: { strip: Parameters<typeof trailingBad>[0] }) {
  const n = trailingBad(strip);
  return n > 1 ? <p className="mon-note">{n} consultas seguidas com falha no fim da faixa.</p> : null;
}

/** Conteúdo da folha de detalhe para cada tipo de item; null quando o item não existe mais na leitura. */
export function sheetContent(spec: OpenSpec, ctx: SheetContext): SheetContent | null {
  const { view: v, input, rows, d, now } = ctx;
  const k = spec.kind, stale = v.mode === "stale";

  if (k === "service") {
    if (!input.result) return null;
    const service = panelServiceRows(input.result.data, input.result.stale || v.freshness.tooOld, now).find(row => row.key === spec.id);
    if (!service) return null;
    return {
      eyebrow: "Disponibilidade de serviços", title: service.name, zabbix: service.key.startsWith("resource:"),
      tags: <span className={`mon-tag t-${ctx.held ? "unknown" : service.status.tone}`}>{service.status.label}</span>,
      body: <dl className="mon-facts">
        <Fact label="Tipo">{service.type}</Fact>
        <Fact label="Disco" num>{service.disk.text}</Fact>
        <Fact label="CPU" num>{service.cpu.text}</Fact>
        <Fact label="RAM" num>{service.ram.text}</Fact>
      </dl>,
    };
  }

  if (k === "app") {
    const a = v.apps.items.find(item => item.id === spec.id);
    if (!a) return null;
    const certAlert = !!a.certTone && a.certTone !== "good";
    // A presença só aparece quando acrescenta algo ("Lento" mas "No ar"); "Indisponível" + "Fora do ar" seria redundante.
    const extra = !a.paused && a.tone === "warn" && a.presenceTone === "good";
    return {
      eyebrow: a.critical ? "Aplicação crítica" : "Aplicação", title: a.name, zabbix: false,
      tags: <><Tag tone={d(a.tone)}>{a.label}</Tag>{extra && <Tag tone={d(a.presenceTone)}>{a.presence}</Tag>}</>,
      body: <>
        <p className="mon-lead">{a.description}</p>
        <dl className="mon-facts is-spaced-lg">
          <Fact label="Motivo">{a.reasonDetail || "—"}</Fact>
          <Fact label="Latência" num>{a.latency}</Fact>
          <Fact label={`No ar ${inWindow(a.uptimeWindow)}`} num>{a.uptime}</Fact>
          <Fact label="Certificado">{a.certText
            ? <span className={certAlert ? `mon-state t-${d(a.certTone!)}` : undefined}><Rich text={a.certText.replace(/^Certificado v/, "V")} /></span>
            : "—"}</Fact>
          <Fact label="Tipo">{a.serviceType}</Fact>
          <Fact label="Criticidade">{a.critical ? "Crítica" : "Não crítica"}</Fact>
        </dl>
        <h3 className="mon-sub-h">Últimos {STRIP_LENGTH} ciclos (≈ {STRIP_LENGTH} min)</h3>
        <Strip slots={a.strip} origin="probe" big />
        <Legend origin="probe" />
        <FailNote strip={a.strip} />
        <p className="mon-note">Consulta a cada 60 s. O overview não traz o horário da última consulta das aplicações.</p>
        {(spec.focus === "cert" || certAlert) && <p className="mon-note is-prop">Limite do painel: o certificado entra em atenção com {CERT_WARN_DAYS} dias ou menos e fica crítico quando vence. O app atual não avisa sobre certificado.</p>}
      </>,
    };
  }

  if (k === "problem") {
    const p = v.problems.find(item => item.id === spec.id);
    if (!p) return null;
    return {
      eyebrow: `Problema do Zabbix · ${RES_TYPES[p.resourceType] ?? p.resourceType}`, title: p.resource, tags: null, zabbix: true,
      body: <><ProblemBlock problem={p} d={d} stale={stale} flat /><p className="mon-note">Um evento do Zabbix vira uma entrada por recurso relacionado.</p></>,
    };
  }

  if (k === "resource") {
    const r = v.criticalResources.find(item => item.id === spec.id);
    if (!r) return null;
    return {
      eyebrow: `Recurso crítico · ${r.kind}`, title: r.name, zabbix: true,
      tags: <><Tag tone={d(r.tone)}>{r.label}</Tag>{r.health && <Tag tone={d(r.health.tone)}>{r.health.label}</Tag>}</>,
      body: <>
        <dl className="mon-facts">
          <Fact label="Tipo">{r.kind}</Fact>
          <Fact label="Máquina" num>{r.machine || "—"}</Fact>
          <Fact label="Serviço">{r.serviceType || "—"}</Fact>
          <Fact label="Health">{r.health ? r.health.label : "—"}</Fact>
        </dl>
        <div className="mon-tiles two"><Tile label="CPU" kind="cpu" metric={r.cpu} /><Tile label="RAM" kind="ram" metric={r.ram} /></div>
        <p className="mon-note">“Atenção” só aparece quando CPU e RAM passam de {HOST_LOAD_BAD_PERCENT}% ao mesmo tempo. A cor da barra identifica a métrica; a gravidade fica no número.</p>
      </>,
    };
  }

  if (k === "resources") {
    return {
      eyebrow: "Recursos críticos", title: "Recursos críticos destacados", zabbix: true,
      tags: <Tag tone="unknown">{input.result?.stale ? "Afetados na última leitura: " : "Afetados: "}{v.summary.criticalAffectedText}</Tag>,
      body: <ResourcesList view={v} d={d} />,
    };
  }

  if (k === "asgard") {
    return { eyebrow: "Hipervisor", title: v.asgard.available ? v.asgard.name : "ASGARD", tags: null, zabbix: true, body: <AsgardDetail view={v} input={input} d={d} focus={spec.focus ?? null} now={now} /> };
  }

  if (k === "signal") return { eyebrow: "Signal", title: v.signal.name || "Signal", tags: null, zabbix: false, body: <SignalDetail view={v} d={d} /> };

  if (k === "vps") {
    const x = v.vps.find(item => item.id === spec.id);
    if (!x) return null;
    return {
      eyebrow: "VPS", title: x.name, zabbix: false, tags: <Tag tone={d(x.tone)}>{x.label}</Tag>,
      body: <>
        <dl className="mon-facts">
          <Fact label="Provedor">{x.provider}</Fact>
          <Fact label="Rede">{x.network}</Fact>
          <Fact label={`Disponível ${inWindow(x.uptimeWindow)}`} num>{x.uptime}</Fact>
          <Fact label="Última consulta"><Rel iso={x.checkedAt} /></Fact>
        </dl>
        <div className="mon-tiles">
          <RawTile label="CPU" kind="cpu" value={x.cpu} text={x.cpuText} />
          <RawTile label="RAM" kind="ram" value={x.ram} text={x.ramText} />
          <RawTile label="Disco" kind="disk" value={x.disk} text={x.diskText} />
        </div>
        <h3 className="mon-sub-h">Últimos {STRIP_LENGTH} ciclos</h3>
        <Strip slots={x.strip} origin="vps" big />
        <Legend origin="vps" />
        <FailNote strip={x.strip} />
        <p className="mon-note">O overview da VPS não traz motivo nem latência: só o estado do monitor, as três porcentagens e a faixa.</p>
      </>,
    };
  }

  if (k === "obj") {
    const row = rows.find(item => item.open.kind === "obj" && item.open.id === spec.id);
    if (!row) return null;
    const base = row.obj.open ? sheetContent(row.obj.open, ctx) : null;
    const problems = row.parts.flatMap(part => {
      const problem = part.problemId ? v.problems.find(item => item.id === part.problemId) : undefined;
      return problem ? [problem] : [];
    });
    const isVm = row.obj.key.startsWith("vm:");
    return {
      eyebrow: row.obj.meta, title: row.obj.name, zabbix: true,
      tags: <Tag tone={row.tone}>{row.tone === "bad" ? "Crítico" : "Atenção"}</Tag>,
      body: <>
        <h3 className="mon-sub-h is-first">Motivos neste item · {row.parts.length}</h3>
        <ul className="mon-alerts">{row.parts.map((part, index) => <li key={index} className={`t-${part.tone}`}>
          <span className="mon-dot" />
          <span>
            <small>{SRC[part.src]}{part.stale ? " · última leitura" : ""}</small>
            {part.tag ? <><Tag tone={part.tag.tone} solid={part.tag.solid}>{part.tag.text}</Tag> </> : null}<Rich text={part.text} />
            {part.proposal && <> <span className="mon-prop">limite do painel</span></>}
          </span>
        </li>)}</ul>
        {problems.length > 0 && <><h3 className="mon-sub-h">Problemas do Zabbix</h3>{problems.map(problem => <ProblemBlock key={problem.id} problem={problem} d={d} stale={stale} />)}</>}
        {isVm && <VmBlock input={input} vmKey={row.obj.key.slice(3)} d={d} now={now} />}
        {base && <>
          <h3 className="mon-sub-h">{isVm ? "Hipervisor ASGARD" : "Detalhe"}</h3>
          {base.tags ? <div className="mon-tags is-below">{base.tags}</div> : null}
          {base.body}
        </>}
      </>,
    };
  }

  if (k === "reasons") {
    const rs = v.verdict.reasons;
    const group = (tone: "bad" | "warn", title: string) => {
      const items = rs.filter(item => item.tone === tone);
      return items.length ? <>
        <h3 className="mon-sub-h">{title} · {items.length}</h3>
        <ul className="mon-alerts">{items.map((item, index) => <li key={index} className={`t-${item.tone}`}>
          <span className="mon-dot" />
          <span><small>{item.sourceLabel}{item.stale ? " · última leitura" : ""}</small><Rich text={item.text} />{item.proposal && <> <span className="mon-prop">limite do painel</span></>}</span>
        </li>)}</ul>
      </> : null;
    };
    return {
      eyebrow: "Veredito", title: v.verdict.title, zabbix: true,
      tags: <Tag tone={v.verdict.tone}>{rs.length ? `${number(rs.length)} ${rs.length === 1 ? "motivo" : "motivos"}` : "Sem motivos"}</Tag>,
      body: <>
        <p className="mon-lead">A tela agrupa por item: {number(rs.length)} {rs.length === 1 ? "motivo" : "motivos"} do veredito {rs.length === 1 ? "vira" : "viram"} {number(rows.length)} {rows.length === 1 ? "item" : "itens"}. Aqui estão todos, um por linha, na ordem do veredito.</p>
        {group("bad", "Motivos críticos")}
        {group("warn", "Motivos em atenção")}
      </>,
    };
  }

  if (k === "fresh") {
    const f = v.freshness;
    return {
      eyebrow: "Atualização", title: "Frescor dos dados", zabbix: false, tags: <Tag tone={f.tone}>{f.label}</Tag>,
      body: <>
        <p className="mon-lead">{pollText(f.poll.text)}</p>
        <dl className="mon-facts is-spaced-lg">
          <Fact label="Última leitura do Zabbix" num>{f.lastUpdated ? f.lastUpdatedText : "—"}</Fact>
          <Fact label="Idade"><Rel iso={f.lastUpdated} /></Fact>
          <Fact label="Próxima consulta">{ctx.view.mode === "loading" ? "—" : <NextPoll />}</Fact>
          <Fact label="Fica desatualizado após">{number(f.limitMs / 1000)} s sem leitura</Fact>
        </dl>
        <h3 className="mon-sub-h">Por origem</h3>
        <ul className="mon-src-list">{f.sources.map(source => <li key={source.key}>
          <b>{source.label}</b><span className="num"><Rel iso={source.at} /></span><small>{source.every}{source.note ? ` · ${source.note}` : ""}</small>
        </li>)}</ul>
        <p className="mon-note">O indicador “desatualizado” do overview cobre só o Zabbix. Aplicações, Signal e VPS têm consultas próprias. Limite do painel: verde só com leitura recente (até {FRESHNESS_MAX_FACTOR} × {number(f.refreshAfterMs / 1000)} s).</p>
      </>,
    };
  }
  return null;
}

/** "Próxima consulta": os segundos restantes vêm do módulo, pelo mesmo relógio da tela. */
function NextPoll() {
  return <span className="num">{useNextPoll()}</span>;
}

function HeldNotes({ held, zabbix, stale }: { held: boolean; zabbix: boolean; stale: boolean }) {
  if (held) return <p className="mon-held-note">A última leitura foi mantida. Os valores não representam confirmação do estado atual.</p>;
  if (zabbix && stale) return <p className="mon-held-note">Leitura do Zabbix desatualizada. Os valores podem não representar o estado atual.</p>;
  return null;
}

type SheetProps = {
  content: SheetContent; held: boolean; zabbixStale: boolean; closing: boolean; dragged: boolean; reducedMotion: () => boolean;
  onRequestClose: (options?: { drag?: boolean }) => void; onClosed: () => void;
};

const BOTTOM_QUERY = "(max-width: 899px)";
const CLOSE_MS = 260;

/**
 * Folha de detalhe: painel lateral (≥ 900 px) ou folha inferior (< 900 px), em `<dialog>` modal.
 * Montada enquanto há item aberto. Esc, toque fora, botão Fechar e (na folha inferior) arrastar para baixo
 * pedem para fechar; o pai devolve o foco a quem abriu.
 */
export function DetailSheet({ content, held, zabbixStale, closing, dragged, reducedMotion, onRequestClose, onClosed }: SheetProps) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y0: number; dy: number; id: number } | null>(null);
  const pressedOutside = useRef(false);
  /** Fechamento feito pelo próprio componente: o evento `close` que ele gera não deve fechar a folha de novo. */
  const selfClose = useRef(false);
  const closeDialog = (dialog: HTMLDialogElement) => { if (dialog.open) { selfClose.current = true; dialog.close(); } };

  // Abre como modal e anima a entrada (duas molduras para a transição pegar o estado inicial).
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    let frame = 0;
    if (reducedMotion()) dialog.classList.add("is-open");
    else frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => dialog.classList.add("is-open")); });
    // No modo estrito (dev) o efeito roda duas vezes: este close() não pode desmontar a folha.
    return () => { cancelAnimationFrame(frame); closeDialog(dialog); };
  }, [reducedMotion]);

  // Saída: tira o estado aberto e só então fecha o diálogo.
  useEffect(() => {
    const dialog = ref.current;
    if (!closing || !dialog) return;
    if (dragged && !reducedMotion()) { dialog.classList.remove("is-dragging"); dialog.style.transform = "translateY(102%)"; }
    dialog.classList.remove("is-open");
    const timer = setTimeout(() => { closeDialog(dialog); onClosed(); }, reducedMotion() ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [closing, dragged, reducedMotion, onClosed]);

  // Conteúdo novo (outro item): volta ao topo do corpo.
  const identity = `${content.eyebrow}|${content.title}`;
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [identity]);

  /** Só o fechamento forçado pelo navegador (Esc repetido sem gesto) chega aqui sem passar pelo componente. */
  function onClose() {
    if (selfClose.current) { selfClose.current = false; return; }
    onClosed();
  }
  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (!event.cancelable) return;
    event.preventDefault();
    onRequestClose();
  }
  function onPointerDown(event: PointerEvent<HTMLDialogElement>) { pressedOutside.current = event.target === event.currentTarget; }
  function onClick(event: MouseEvent<HTMLDialogElement>) {
    if (pressedOutside.current && event.target === event.currentTarget) onRequestClose();
    pressedOutside.current = false;
  }

  /** Folha inferior: arrastar para baixo mais de 90 px fecha. */
  function dragStart(event: PointerEvent<HTMLDivElement>) {
    const dialog = ref.current;
    if (!dialog || closing || !window.matchMedia(BOTTOM_QUERY).matches || (event.target instanceof Element && event.target.closest("button"))) return;
    drag.current = { y0: event.clientY, dy: 0, id: event.pointerId };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* sem captura, o arrasto segue pelo alvo */ }
    dialog.classList.add("is-dragging");
  }
  function dragMove(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current, dialog = ref.current;
    if (!state || !dialog || event.pointerId !== state.id) return;
    state.dy = Math.max(0, event.clientY - state.y0);
    dialog.style.transform = `translateY(${state.dy}px)`;
  }
  function dragEnd(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current, dialog = ref.current;
    if (!state || !dialog || event.pointerId !== state.id) return;
    drag.current = null;
    if (state.dy > 90) { onRequestClose({ drag: true }); return; }
    dialog.classList.remove("is-dragging");
    dialog.style.transform = "";
  }

  return <dialog ref={ref} className="mon-sheet" aria-labelledby={titleId}
    onCancel={onCancel} onClose={onClose} onPointerDown={onPointerDown} onClick={onClick}>
    <div className="mon-sheet-top" onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd}>
      <div className="mon-sheet-grab" aria-hidden="true" />
      <div className="mon-sheet-head">
        <div className="mon-sheet-titles">
          <p className="mon-sheet-eyebrow">{content.eyebrow}</p>
          <h2 id={titleId}>{content.title}</h2>
          {content.tags ? <div className="mon-tags">{content.tags}</div> : null}
        </div>
        <button ref={closeRef} type="button" className="icon-btn" aria-label="Fechar detalhe" onClick={() => onRequestClose()}><Icon name="close" /></button>
      </div>
    </div>
    <div ref={bodyRef} className={`mon-sheet-body${held ? " is-held" : ""}`}>
      <HeldNotes held={held} zabbix={content.zabbix} stale={zabbixStale} />
      {content.body}
    </div>
    <p className="mon-sheet-foot"><Icon name="history" />Volta ao resumo após 2 min sem toque.</p>
  </dialog>;
}
