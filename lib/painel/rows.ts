/**
 * Painel pessoal (tablet) · derivações da tela do Monitoramento.
 *
 * Porte tipado e puro de RELANCE (<script id="derive"> do protótipo aprovado):
 *   reasons(view, input): um item por motivo do veredito, com o OBJETO a que pertence.
 *                         Espelha collectReasons: a contagem bate com verdict.counts.
 *   rows(view, input):    os motivos agrupados por objeto (gateway, VM, storage…):
 *                         uma linha por objeto, com várias partes. É o que a tela lista.
 *   areas(view, input):   a faixa fixa das 6 áreas, sempre na mesma ordem.
 */
import { number } from "../dashboard/format.ts";
import { emptyTexts, resourcePool, TONE_RANK, type AsgardView, type CriticalResourceView, type PainelInput, type PainelView, type ProblemView, type Tone } from "./view.ts";

export const RANK = TONE_RANK;
export const RES_TYPES: Record<string, string> = { host: "Host", vm: "VM", docker_container: "Container", configured_resource: "Recurso configurado" };

export type IconName = "world" | "server" | "box" | "alert" | "stack" | "exchange" | "cloud" | "database" | "desktop";
export type OpenKind = "service" | "app" | "resource" | "resources" | "asgard" | "signal" | "vps" | "problem" | "obj" | "reasons" | "fresh";
export type OpenSpec = { kind: OpenKind; id?: string | null; focus?: string | null };
export type Part = { v: string; u?: string };
export type RowMetric = { parts: Part[]; cap: string; since?: undefined } | { since: string; cap: string; parts?: undefined };
export type RowObject = { key: string; name: string; meta: string; icon: IconName; open: OpenSpec | null };
export type PartSource = "aplicacoes" | "certificados" | "recursos" | "zabbix" | "asgard" | "signal" | "vps";
export type ReasonPart = {
  tone: Tone; src: PartSource; text: string; stateTone?: Tone; proposal: boolean; stale: boolean;
  metric: RowMetric | null; tag: { text: string; tone: Tone; solid: boolean } | null; open: OpenSpec | null; problemId?: string;
};
export type ObjectReason = { obj: RowObject; part: ReasonPart };
export type Row = { key: string; obj: RowObject; parts: ReasonPart[]; tone: Tone; metric: RowMetric | null; stale: boolean; open: OpenSpec; index: number };
export type AreaKey = "apps" | "recursos" | "zabbix" | "asgard" | "signal" | "vps";
export type Area = { key: AreaKey; label: string; icon: IconName; tone: Tone; old: boolean; n: Part[]; of?: string | null; unit: string; sub: string };

const plural = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;

/** Dado velho nunca aparece verde (nem azul): com a última leitura mantida, vira cinza. */
export function demote(tone: Tone, held: boolean): Tone { return held && (tone === "good" || tone === "info") ? "unknown" : tone; }
/** Falha do poll com a última leitura mantida na tela. */
export function isHeld(view: PainelView, input: PainelInput) { return view.mode === "failed" && !!input.result; }
/** Tom conservador de um grupo: qualquer incerteza deixa cinza, nunca verde. */
export function groupTone(tones: Tone[]): Tone {
  if (!tones.length) return "unknown";
  if (tones.includes("bad")) return "bad";
  if (tones.includes("warn")) return "warn";
  if (tones.includes("unknown")) return "unknown";
  if (tones.includes("info")) return "info";
  return "good";
}
/** Duração em partes para número grande: 184 → [3 min][4 s] (mesmo texto de formatOldest). */
export function durParts(seconds: number | null | undefined): Part[] {
  if (seconds == null) return [{ v: "—" }];
  if (seconds < 60) return [{ v: String(seconds), u: "s" }];
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60), rest = seconds % 60;
    return rest ? [{ v: String(minutes), u: "min" }, { v: String(rest), u: "s" }] : [{ v: String(minutes), u: "min" }];
  }
  return [{ v: String(Math.floor(seconds / 3600)), u: "h" }];
}
/** Tempo desde `iso` em partes ("18 min", "2 dias"). */
export function sinceParts(iso: string, now: number): Part[] {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return [{ v: "—" }];
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return [{ v: String(s), u: "s" }];
  const m = Math.floor(s / 60); if (m < 60) return [{ v: String(m), u: "min" }];
  const h = Math.floor(m / 60); if (h < 24) return [{ v: String(h), u: "h" }];
  const d = Math.floor(h / 24); return [{ v: String(d), u: d === 1 ? "dia" : "dias" }];
}
export function pctParts(text: string | null | undefined): Part[] { const m = /^([\d.,]+)%$/.exec(text || ""); return m ? [{ v: m[1], u: "%" }] : [{ v: text || "—" }]; }
export function msParts(text: string | null | undefined): Part[] { const m = /^([\d.,]+) ms$/.exec(text || ""); return m ? [{ v: m[1], u: "ms" }] : [{ v: text || "—" }]; }
/** Falhas seguidas no fim da faixa (a faixa é alinhada à esquerda; null = sem registro). */
export function trailingBad(strip: Array<Tone | null>) {
  let i = strip.length - 1, n = 0;
  while (i >= 0 && strip[i] === null) i--;
  while (i >= 0 && strip[i] === "bad") { n++; i--; }
  return n;
}
/** "0 em execução de 8 VMs · 8 sem estado atual" engana: sem estado atual não é zero. */
export function vmsFooter(g: AsgardView) {
  if (!g.available) return null;
  if (g.vmsTotal && g.vmsRunning === 0 && g.vmsNoState === g.vmsTotal) return `— em execução · ${plural(g.vmsNoState, "VM sem estado atual", "VMs sem estado atual")}`;
  return g.footer;
}

// ── Motivos com objeto ──────────────────────────────────────────────
export function reasons(v: PainelView, input: PainelInput): ObjectReason[] {
  const result = input.result;
  if (!result) return [];
  const ready = result.availability === "ready", stale = !!result.stale;
  const data = result.data, g = v.asgard;
  const raw = resourcePool(data);
  const critByHost = new Map<string, CriticalResourceView>(), critByRef = new Map<string, CriticalResourceView>();
  for (const r of v.criticalResources) {
    const item = raw.get(r.id);
    if (!item) continue;
    if (item.config.resourceType === "host") critByHost.set(item.config.zabbixHostKey, r);
    else if (item.resource && "reference" in item.resource) critByRef.set(item.resource.reference, r);
  }
  const vmByKey = new Map((data.asgardSummary?.vms ?? []).map(vm => [vm.vmKey, vm] as const));
  const hasCrit = [...raw.values()].some(r => r.config?.critical);
  const rawProblems = new Map((data.problems ?? []).map(p => [p.id, p] as const));

  const objRes = (r: CriticalResourceView): RowObject => ({ key: `res:${r.id}`, name: r.name, meta: `Recurso crítico · ${r.kind}${r.machine ? ` · ${r.machine}` : ""}`, icon: r.kind === "Servidor" ? "server" : "box", open: { kind: "resource", id: r.id } });
  const objAsgard = (): RowObject => ({ key: `host:${g.hostKey}`, name: g.name, meta: "Hipervisor · ASGARD", icon: "stack", open: { kind: "asgard" } });
  const objHost = (hostKey: string, name: string): RowObject => {
    const crit = critByHost.get(hostKey);
    if (crit) return objRes(crit);
    if (g.available && hostKey === g.hostKey) return objAsgard();
    return { key: `host:${hostKey}`, name: name || hostKey, meta: "Host · Zabbix", icon: "server", open: null };
  };
  const objVm = (vmKey: string, name: string): RowObject => {
    const vm = vmByKey.get(vmKey);
    return { key: `vm:${vmKey}`, name: (vm && (vm.displayName || vm.name)) || name || vmKey, meta: `VM · ASGARD · ${vmKey}`, icon: "desktop", open: { kind: "asgard", focus: vmKey } };
  };
  const objProblem = (p: ProblemView): RowObject => {
    const ref = rawProblems.get(p.id)?.resource ?? null;
    const t = p.resourceType;
    if (t === "vm" && ref?.reference) return objVm(ref.reference, p.resource);
    if (t === "docker_container" && ref?.reference && critByRef.has(ref.reference)) return objRes(critByRef.get(ref.reference)!);
    if (t === "host" && ref) return objHost(ref.hostKey, p.resource);
    return { key: `prob:${p.id}`, name: p.resource, meta: `${RES_TYPES[t] || t} · Zabbix`, icon: "server", open: null };
  };

  const list: ObjectReason[] = [];
  const add = (obj: RowObject, part: Partial<ReasonPart> & Pick<ReasonPart, "tone" | "src" | "text">) => {
    list.push({ obj, part: { proposal: false, stale: false, metric: null, tag: null, open: obj.open, ...part } });
  };
  const failsMetric = (fails: number): RowMetric | null => fails ? { parts: [{ v: String(fails) }], cap: fails === 1 ? "falha na última consulta" : "falhas seguidas" } : null;

  // Aplicações: tom do ITEM igual ao app; o peso no veredito pondera `critical`.
  for (const a of v.apps.items) {
    if (a.paused || a.reason === null) continue;
    const obj: RowObject = { key: `app:${a.id}`, name: a.name, meta: `${a.critical ? "Aplicação crítica" : "Aplicação"} · ${a.serviceType}`, icon: "world", open: { kind: "app", id: a.id } };
    if (a.reason >= 3) {
      add(obj, { tone: a.critical ? "bad" : "warn", src: "aplicacoes", text: a.label + (a.reasonDetail ? ` · ${a.reasonDetail}` : ""), stateTone: a.tone, metric: failsMetric(trailingBad(a.strip)) });
    } else if (a.reason === 1) add(obj, { tone: "warn", src: "aplicacoes", text: a.label, stateTone: a.tone, metric: { parts: msParts(a.latency), cap: "latência" } });
    else if (a.reason === 2) add(obj, { tone: "warn", src: "aplicacoes", text: a.label + (a.reasonDetail ? ` · ${a.reasonDetail}` : ""), stateTone: a.tone });
    if ((a.certTone === "warn" || a.certTone === "bad") && a.certDays !== null) {
      const d = a.certDays;
      add(obj, {
        tone: a.certTone, src: "certificados", text: a.certText ?? "", stateTone: a.certTone, proposal: true,
        metric: { parts: [{ v: number(Math.abs(d)), u: Math.abs(d) === 1 ? "dia" : "dias" }], cap: d > 0 ? "para vencer" : d === 0 ? "vence hoje" : "vencido" },
        open: { kind: "app", id: a.id, focus: "cert" },
      });
    }
  }

  if (ready) {
    const badCrit = v.criticalResources.filter(r => r.tone === "bad");
    for (const r of badCrit) add(objRes(r), { tone: "bad", src: "recursos", text: r.label, stateTone: r.tone, stale });
    const affected = v.summary.criticalAffected;
    if (affected !== null && affected > badCrit.length) {
      add({ key: "res-affected", name: plural(affected, "recurso crítico afetado", "recursos críticos afetados"), meta: "Recursos críticos · contagem do Zabbix", icon: "server", open: { kind: "resources" } },
        { tone: "bad", src: "recursos", text: "Contagem do Zabbix", stale });
    }
    if (affected === null && hasCrit) {
      add({ key: "res-null", name: "Recursos críticos sem estado atual", meta: "Recursos críticos", icon: "server", open: { kind: "resources" } },
        { tone: "warn", src: "recursos", text: "Afetados: —", stale });
    }
    for (const p of v.problems) {
      if (p.severity < 2) continue;
      add(objProblem(p), {
        tone: p.severity >= 4 ? "bad" : "warn", src: "zabbix", text: p.text, tag: { text: p.label, tone: p.tone, solid: p.severity === 5 || p.severity === 3 },
        metric: { since: p.startedAt, cap: "em aberto" }, stale, open: { kind: "problem", id: p.id }, problemId: p.id,
      });
    }
    if (g.available && g.status.value === "unreachable" && g.status.tone === "bad") add(objAsgard(), { tone: "bad", src: "asgard", text: "Indisponível", stateTone: "bad" });
    for (const vm of g.vmsAttention) {
      if (vm.state === "stopped" || vm.state === "paused") add(objVm(vm.key, vm.name), { tone: "warn", src: "asgard", text: `Estado no hipervisor: ${vm.label}`, stateTone: vm.tone });
    }
    for (const s of g.storages) {
      if (s.tone !== "bad" && s.tone !== "warn") continue;
      add(g.available ? objAsgard() : { key: `sto:${s.key}`, name: `Storage ${s.name}`, meta: "ASGARD", icon: "database", open: { kind: "asgard" } }, {
        tone: s.tone, src: "asgard", text: `Storage ${s.name} em ${s.text}`, stateTone: s.tone, proposal: true,
        metric: { parts: pctParts(s.text), cap: `${s.name.split(" ")[0]} ocupado` }, open: { kind: "asgard", focus: s.key },
      });
    }
  }

  // Signal: estado 1, eventos e idade da fila (limite do painel), já reunidos em signal.alerts.
  if (v.signal.available) {
    for (const alert of v.signal.alerts) {
      const metric: RowMetric | null = alert.id === "queue-age" ? { parts: durParts(v.signal.oldestSeconds), cap: "item mais antigo" }
        : alert.id === "dlq" ? { parts: [{ v: number(v.signal.dead) }], cap: "em dead letter" } : null;
      add({ key: `signal:${v.signal.id}`, name: v.signal.name ?? "Signal", meta: "Signal · fluxo de mensagens", icon: "exchange", open: { kind: "signal" } },
        { tone: alert.tone, src: "signal", text: alert.text, stateTone: alert.tone, metric, proposal: alert.proposal });
    }
  }

  // VPS: "Fora do ar" é bad no app (vps/labels.ts).
  for (const x of v.vps) {
    if (x.state !== "down") continue;
    add({ key: `vps:${x.id}`, name: x.name, meta: `VPS · ${x.provider}`, icon: "cloud", open: { kind: "vps", id: x.id } },
      { tone: "bad", src: "vps", text: x.label, stateTone: x.tone, metric: failsMetric(trailingBad(x.strip)) });
  }

  return list.map((x, i) => [x, i] as const).sort((a, b) => RANK[b[0].part.tone] - RANK[a[0].part.tone] || a[1] - b[1]).map(([x]) => x);
}

/** Métrica da linha: a do motivo mais grave; no mesmo tom, prefere grandeza ("91,3 %") a tempo em aberto. */
function pickMetric(parts: ReasonPart[]): RowMetric | null {
  let best: ReasonPart | null = null;
  for (const p of parts) {
    if (!p.metric) continue;
    if (!best || !best.metric) { best = p; continue; }
    if (RANK[p.tone] > RANK[best.tone]) { best = p; continue; }
    if (RANK[p.tone] === RANK[best.tone] && best.metric.since && !p.metric.since) best = p;
  }
  return best?.metric ?? null;
}

export function rows(v: PainelView, input: PainelInput): Row[] {
  const map = new Map<string, { obj: RowObject; parts: ReasonPart[] }>();
  for (const item of reasons(v, input)) {
    const entry = map.get(item.obj.key);
    if (entry) entry.parts.push(item.part);
    else map.set(item.obj.key, { obj: item.obj, parts: [item.part] });
  }
  return [...map.entries()].map(([k, r], index): Row => ({
    key: `row-${k}`, obj: r.obj, parts: r.parts,
    tone: r.parts[0].tone,   // as partes já vêm do mais grave para o menos grave
    metric: pickMetric(r.parts),
    stale: r.parts.some(p => p.stale),
    open: r.parts.length === 1 && r.parts[0].open ? r.parts[0].open : { kind: "obj", id: k },
    index,
  })).sort((a, b) => RANK[b.tone] - RANK[a.tone] || a.index - b.index);
}

export function rowCounts(list: Row[]) {
  return { bad: list.filter(r => r.tone === "bad").length, warn: list.filter(r => r.tone === "warn").length };
}

// ── Faixa fixa das áreas ────────────────────────────────────────────
const AREA_SRC: Record<AreaKey, PartSource[]> = { apps: ["aplicacoes", "certificados"], recursos: ["recursos"], zabbix: ["zabbix"], asgard: ["asgard"], signal: ["signal"], vps: ["vps"] };
function alertsText(n: number) { return n ? plural(n, "alerta", "alertas") : "Sem alertas"; }

export function areas(v: PainelView, input: PainelInput): Area[] {
  const held = isHeld(v, input);
  const stale = !!input.result?.stale;
  const d = (t: Tone) => demote(t, held);
  const rs = reasons(v, input);
  const count = (key: AreaKey) => rs.filter(r => AREA_SRC[key].includes(r.part.src)).length;
  const res: Area[] = [];
  const push = (o: Omit<Area, "old"> & { old?: boolean }) => {
    const area: Area = { ...o, old: held || !!o.old };
    if (held && area.sub && area.n[0].v !== "—") area.sub = `Última leitura · ${area.sub}`;
    res.push(area);
  };
  const dash: Part[] = [{ v: "—" }];

  // Aplicações (sondas, consulta própria)
  const a = v.apps;
  if (!a.items.length) push({ key: "apps", label: "Aplicações", icon: "world", tone: "unknown", n: dash, unit: "", sub: a.emptyText || emptyTexts.apps });
  else if (a.total && a.waiting === a.total) push({ key: "apps", label: "Aplicações", icon: "world", tone: "unknown", n: dash, unit: "no ar", sub: a.headline });
  else push({
    key: "apps", label: "Aplicações", icon: "world", tone: d(a.tone), n: [{ v: number(a.up) }], of: number(a.total), unit: "no ar",
    sub: [alertsText(count("apps")), a.paused ? plural(a.paused, "pausada", "pausadas") : null].filter(Boolean).join(" · "),
  });

  // Recursos críticos (Zabbix)
  const cr = v.criticalResources;
  if (!cr.length) push({ key: "recursos", label: "Recursos críticos", icon: "server", tone: "unknown", n: dash, unit: "", sub: emptyTexts.criticalResources });
  else if (stale || cr.every(r => r.tone === "unknown")) {
    const labels = cr.map(r => r.label).filter((x, i, all) => all.indexOf(x) === i);
    push({ key: "recursos", label: "Recursos críticos", icon: "server", tone: "unknown", old: stale, n: dash, unit: "disponíveis", sub: `${plural(cr.length, "configurado", "configurados")} · ${labels.join(" · ")}` });
  } else {
    const ok = cr.filter(r => r.tone === "good").length;
    push({ key: "recursos", label: "Recursos críticos", icon: "server", tone: d(groupTone(cr.map(r => r.tone))), n: [{ v: number(ok) }], of: number(cr.length), unit: "disponíveis", sub: `Afetados no Zabbix: ${v.summary.criticalAffectedText}` });
  }

  // Problemas do Zabbix (os de Informação só aparecem aqui)
  const pm = v.problemsMeta;
  if (pm.total == null) push({ key: "zabbix", label: "Problemas", icon: "alert", tone: "unknown", n: dash, unit: "ativos", sub: pm.emptyText || "Sem dados da origem" });
  else if (stale) push({ key: "zabbix", label: "Problemas", icon: "alert", tone: "unknown", old: true, n: dash, unit: "ativos", sub: `Desatualizado · última leitura: ${number(pm.total)}` });
  else if (!pm.total) push({ key: "zabbix", label: "Problemas", icon: "alert", tone: d("good"), n: [{ v: "0" }], unit: "ativos", sub: pm.emptyText ?? emptyTexts.problems });
  else {
    const c = pm.counts;
    push({
      key: "zabbix", label: "Problemas", icon: "alert", tone: d(pm.tone), n: [{ v: number(pm.total) }], unit: pm.total === 1 ? "ativo" : "ativos",
      sub: [c.bad ? plural(c.bad, "crítico", "críticos") : null, c.warn ? `${number(c.warn)} em atenção` : null, c.info ? plural(c.info, "informativo", "informativos") : null].filter(Boolean).join(" · ") || "Não classificado",
    });
  }

  // ASGARD (Zabbix)
  const g = v.asgard;
  if (!g.available) push({ key: "asgard", label: "ASGARD", icon: "stack", tone: "unknown", n: dash, unit: "VMs", sub: g.emptyText ?? emptyTexts.asgard });
  else if (stale || g.status.label === "Desatualizado") {
    push({ key: "asgard", label: "ASGARD", icon: "stack", tone: "unknown", old: true, n: dash, of: g.vmsTotal ? number(g.vmsTotal) : null, unit: "VMs", sub: `${g.vmsNoState ? `${plural(g.vmsNoState, "sem estado atual", "sem estado atual")} · ` : ""}Desatualizado` });
  } else {
    const stopped = g.vmsAttention.filter(vm => vm.state === "stopped" || vm.state === "paused").length;
    const full = g.fullestStorage;
    const issues = [stopped ? plural(stopped, "VM parada", "VMs paradas") : null, full && (full.tone === "warn" || full.tone === "bad") ? `${full.name.split(" ")[0]} em ${full.text}` : null].filter((x): x is string => !!x);
    // "Disponível" só aparece quando não há nada mais importante a dizer.
    const sub = (g.status.tone === "good" && issues.length ? issues : [g.status.label, ...issues, ...(g.tone === "good" && g.cpu.valid ? [`CPU ${g.cpu.text}`] : [])]).join(" · ");
    push({ key: "asgard", label: "ASGARD", icon: "stack", tone: d(g.tone), n: [{ v: number(g.vmsRunning) }], of: number(g.vmsTotal), unit: "VMs", sub });
  }

  // Signal (consulta própria)
  const s = v.signal;
  if (!s.available) push({ key: "signal", label: "Signal", icon: "exchange", tone: "unknown", n: dash, unit: "", sub: s.emptyText ?? emptyTexts.signal });
  else if (s.outbox == null && s.inbox == null) push({ key: "signal", label: "Signal", icon: "exchange", tone: d(s.tone), n: dash, unit: "na fila", sub: [s.label, s.workers].join(" · ") });
  else {
    const ids = s.alerts.map(alert => alert.id);
    const queued = (s.outbox || 0) + (s.inbox || 0);
    const stateLabel = s.stateTone === "good" ? null : s.label;   // com alerta, "Disponível" não acrescenta
    if (ids.includes("queue-age")) {
      push({ key: "signal", label: "Signal", icon: "exchange", tone: d(s.tone), n: durParts(s.oldestSeconds), unit: "mais antigo", sub: [stateLabel, s.dead ? `${number(s.dead)} em dead letter` : `${number(queued)} na fila`].filter(Boolean).join(" · ") });
    } else if (ids.includes("dlq")) {
      push({ key: "signal", label: "Signal", icon: "exchange", tone: d(s.tone), n: [{ v: number(s.dead) }], unit: "em dead letter", sub: [stateLabel, `${number(queued)} na fila`].filter(Boolean).join(" · ") });
    } else {
      push({ key: "signal", label: "Signal", icon: "exchange", tone: d(s.tone), n: [{ v: number(queued) }], unit: "na fila", sub: [s.label, s.oldestText].filter(Boolean).join(" · ") });
    }
  }

  // VPS (consulta própria)
  const vp = v.vps;
  if (!vp.length) push({ key: "vps", label: "VPS", icon: "cloud", tone: "unknown", n: dash, unit: "", sub: emptyTexts.vps });
  else if (vp.every(x => x.state === "pending")) push({ key: "vps", label: "VPS", icon: "cloud", tone: "unknown", n: dash, unit: "disponíveis", sub: "Aguardando consulta" });
  else {
    const up = vp.filter(x => x.state === "up").length;
    const notUp = vp.filter(x => x.state !== "up");
    push({
      key: "vps", label: "VPS", icon: "cloud", tone: d(groupTone(vp.map(x => x.tone))), n: [{ v: number(up) }], of: number(vp.length), unit: "disponíveis",
      sub: notUp.length ? notUp.map(x => `${x.name} ${x.label.replace(/ /g, " ")}`).join(" · ") : vp[0].network,   // "Fora do ar" não quebra
    });
  }
  return res;
}

/** Frase do estado calmo, quando não há linhas em Crítico/Atenção. */
export function quiet(v: PainelView, list: Row[]) {
  if (v.mode === "loading" || list.length) return null;
  if (v.mode === "failed") return "Nenhum alerta na última leitura mantida.";
  if (v.mode === "stale") return "Aplicações, Signal e VPS sem alertas. Os itens do Zabbix aguardam nova coleta.";
  if (v.mode === "no_data") return "Ainda não há leitura para avaliar.";
  if (v.verdict.tone === "unknown") return "Nenhum alerta, mas há evidências desatualizadas.";
  return "Nada exige sua atenção agora.";
}
