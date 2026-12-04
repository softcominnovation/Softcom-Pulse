/**
 * Painel pessoal (tablet) · view model do módulo Monitoramento.
 *
 * Porte tipado e puro de `toView` do protótipo aprovado (painel-tablet.html,
 * <script id="fixtures">). Recebe o ReadResult<Overview> real e o estado do poll e
 * devolve tudo o que a tela mostra: veredito, frescor, problemas, aplicações,
 * ASGARD, Signal, VPS, recursos críticos e summary.
 *
 * Regras:
 * - Os rótulos e tons de cada item seguem o app (helpers reaproveitados abaixo).
 * - O veredito geral NÃO existe no app: é regra do painel.
 * - Os limites marcados como "LIMITE DO PAINEL" não existem no app.
 * - Nulo nunca vira 0: contagens ausentes aparecem como "—".
 * - Dado velho nunca aparece verde.
 */
import type {
  AsgardSummary, ConfiguredResource, Host, Metric, Overview, Problem, ProbeCard, ReadResult, SignalFlowBlockData,
  SignalOverviewCard, Summary, VirtualMachine,
} from "../monitoring/contracts.ts";
import type { MonitorState, StandaloneVpsHighlight } from "../config/standalone-vps.ts";
import { signalStates, signalStripLength } from "../config/signal-targets.ts";
import { certRemainingDays, formatLatency, formatUptime, probePresence, probeStatus, uptimePercent } from "../probe/status.ts";
import { signalStateLabel, signalStateTone, signalWorkersLabel } from "../signal/labels.ts";
import { signalAttentionEvents, type SignalAttentionEvent } from "../signal/events.ts";
import { publicVpsNetworkLabel, vpsAvailability, vpsMonitorLabel, vpsStrip, vpsUptimeLabel } from "../vps/labels.ts";
import { healthStates, severities } from "../services/presentation.ts";
import { currentMetric, serviceAvailability, serviceLoadThreshold } from "../dashboard/service-availability.ts";
import { isOld, metricValue, number, qualityText, timestamp } from "../dashboard/format.ts";
import { selectProblems } from "../dashboard/block-options.ts";
import { isAvailabilityPanelData } from "../dashboard/availability-cards.ts";
import { evidenceExpired } from "../infrastructure/navigation.ts";

// ═══════════════════════════════════════════════════════════════════════
// 1. CONSTANTES
// ═══════════════════════════════════════════════════════════════════════

/** Intervalo padrão do coletor e do polling do overview (lib/server/cache/snapshots.ts). */
export const DEFAULT_REFRESH_AFTER_MS = 20000;
/** Faixa de presença: 40 posições (probe-strip.tsx). */
export const STRIP_LENGTH = signalStripLength;
/**
 * Sondas, VPS e Signal consultam a própria origem a cada 60 s por padrão
 * (external-services.ts, standalone-vps.ts, signal-targets.ts). O overview não traz
 * o intervalo configurado, então a tela mostra o padrão.
 */
export const SOURCE_INTERVAL_TEXT = "a cada 60 s";

// ── LIMITES DO PAINEL (NÃO EXISTEM NO APP) ──────────────────────────────
// O app não tem limite para storage, não usa a idade da fila no estado do Signal
// e não avisa sobre certificado. Estes valores são regra do painel do tablet.
/** LIMITE DO PAINEL: storage do hipervisor em atenção a partir de 85%. */
export const STORAGE_WARN_PERCENT = 85;
/** LIMITE DO PAINEL: storage do hipervisor crítico a partir de 95%. */
export const STORAGE_BAD_PERCENT = 95;
/** LIMITE DO PAINEL: item mais antigo da fila do Signal acima de 60 s vira atenção. */
export const SIGNAL_QUEUE_AGE_WARN_SECONDS = 60;
/** LIMITE DO PAINEL: item mais antigo da fila do Signal acima de 120 s vira crítico. */
export const SIGNAL_QUEUE_AGE_BAD_SECONDS = 120;
/** LIMITE DO PAINEL: certificado TLS faltando 15 dias ou menos vira atenção; vencido vira crítico. */
export const CERT_WARN_DAYS = 15;
/** LIMITE DO PAINEL: só colore o NÚMERO de CPU/RAM; não entra no veredito. */
export const HOST_LOAD_WARN_PERCENT = 80;
/** Igual ao limite de carga do app (serviceLoadThreshold). */
export const HOST_LOAD_BAD_PERCENT = serviceLoadThreshold;
/** LIMITE DO PAINEL: a leitura do Zabbix vira "Desatualizado" depois de N × refreshAfterMs. */
export const FRESHNESS_MAX_FACTOR = 2;

export type Tone = "good" | "warn" | "bad" | "info" | "unknown";
export type VerdictTone = "good" | "warn" | "bad" | "unknown";

/** Ordem de gravidade dos tons (states.tsx). */
export const TONE_RANK: Record<Tone, number> = { bad: 4, warn: 3, info: 2, good: 1, unknown: 0 };

export function worstTone(tones: Array<Tone | null | undefined>): Tone {
  let best: Tone | null = null;
  for (const tone of tones) {
    if (!tone) continue;
    if (best === null || TONE_RANK[tone] > TONE_RANK[best]) best = tone;
  }
  return best ?? "unknown";
}

function asTone(value: string): Tone {
  return value === "good" || value === "warn" || value === "bad" || value === "info" ? value : "unknown";
}

// ═══════════════════════════════════════════════════════════════════════
// 2. FORMATAÇÃO E TEMPO (America/Fortaleza vem de lib/dashboard/format.ts)
// ═══════════════════════════════════════════════════════════════════════

export function percentText(value: number | null | undefined) { return value == null ? "—" : `${number(value, 1)}%`; }
export function plural(n: number, one: string, many: string) { return `${number(n)} ${n === 1 ? one : many}`; }

/** Tempo relativo curto para leitura de relance ("há 18 min"). */
export function relativeTime(iso: string | null | undefined, nowMs: number) {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const seconds = Math.max(0, Math.floor((nowMs - at) / 1000));
  if (seconds < 5) return "agora";
  if (seconds < 60) return `há ${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours < 6) return rest ? `há ${hours} h ${rest} min` : `há ${hours} h`;
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Duração curta ("3 min 4 s"). */
export function formatDuration(seconds: number | null | undefined) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60), rest = seconds % 60;
    return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
  }
  return `${Math.floor(seconds / 3600)} h`;
}

/** Porte de components/dashboard/blocks.tsx (formatOldest). */
export function formatOldest(seconds: number | null | undefined) {
  if (seconds == null) return "Sem idade informada";
  return `Mais antigo: ${formatDuration(seconds)}`;
}

/** Últimas 40 posições, alinhadas à esquerda; posição vazia = null (probe-strip.tsx). */
export function stripSlots(values: number[] | null | undefined, length = STRIP_LENGTH): Array<number | null> {
  const points = (values ?? []).slice(-length);
  return Array.from({ length }, (_, index) => points[index] ?? null);
}

// ═══════════════════════════════════════════════════════════════════════
// 3. RÓTULOS QUE VIVEM EM COMPONENTES DO APP (portados aqui para ficarem puros)
// ═══════════════════════════════════════════════════════════════════════

/** Detalhe do motivo da sonda (códigos de lib/config/external-services.ts). O app só mostra o rótulo. */
export const probeReasonDetail: Record<number, string> = {
  1: "resposta lenta", 2: "não autorizado", 3: "status HTTP inesperado", 4: "resposta fora do esperado",
  5: "tempo esgotado", 6: "falha de rede", 7: "falha de TLS",
};

/** Mesmo mapa de vpsReasonColor (lib/vps/labels.ts), em tons. */
export function vpsReasonTone(reason: number): Tone {
  if (reason === 0 || reason === 4) return "good";
  if (reason === 1) return "warn";
  return "bad";
}

const statusLabels: Record<string, string> = {
  reachable: "Disponível", unreachable: "Indisponível", unknown: "Desconhecido", running: "Em execução", stopped: "Parado", paused: "Pausado",
  restarting: "Reiniciando", created: "Criado", removing: "Em remoção", dead: "Encerrado", healthy: "Saudável", unhealthy: "Falha no healthcheck",
  starting: "Iniciando", not_configured: "Sem healthcheck", info: "Informação", warning: "Atenção", critical: "Crítico",
};
export type StatusPill = { value: string | null; label: string; tone: Tone };
/**
 * Porte de <Status> (components/dashboard/metrics.tsx). VM stopped/paused é WARN aqui,
 * enquanto containerStates trata container stopped como BAD: os dois convivem no app.
 */
export function statusPill(value: string, stale = false): StatusPill {
  const state = stale ? "unknown" : value;
  const tone: Tone = ["reachable", "running", "healthy"].includes(state) ? "good"
    : ["unreachable", "dead", "unhealthy", "critical"].includes(state) ? "bad"
      : ["stopped", "paused", "restarting", "starting", "warning"].includes(state) ? "warn"
        : state === "info" ? "info" : "unknown";
  return { value, label: stale ? "Desatualizado" : statusLabels[state] ?? "Desconhecido", tone };
}

/** Porte de components/dashboard/signal-card.tsx: conta só state 0 na faixa, com Math.round. */
export function signalUptimeLabel(strip: number[]) {
  const points = strip.slice(-STRIP_LENGTH);
  if (!points.length) return "—";
  const ok = points.filter(state => state === signalStates.ok).length;
  return `${Math.round((ok / points.length) * 100)}%`;
}

type SignalTarget = NonNullable<SignalFlowBlockData["target"]>;
export type SignalQueueRow = { id: "outbox" | "inbox" | "dead"; tone: Tone; text: string; value: number | null; valueText: string };
/** Porte de components/dashboard/signal-flow.tsx (fila > 0 e dead letter > 0 ficam warn no app). */
export function signalPipelineRows(target: SignalTarget): SignalQueueRow[] {
  const outbox = target.outboxPending, inbox = target.inboxPending;
  const dead = (target.outboxDead ?? 0) + (target.inboxDead ?? 0);
  const noDead = target.outboxDead == null && target.inboxDead == null;
  return [
    { id: "outbox", tone: outbox == null ? "unknown" : outbox > 0 ? "warn" : "good", text: "Saída · outbox na fila", value: outbox, valueText: number(outbox) },
    { id: "inbox", tone: inbox == null ? "unknown" : inbox > 0 ? "warn" : "good", text: "Entrada · inbox na fila", value: inbox, valueText: number(inbox) },
    { id: "dead", tone: noDead ? "unknown" : dead > 0 ? "warn" : "good", text: "Dead letter", value: noDead ? null : dead, valueText: noDead ? "—" : number(dead) },
  ];
}

/** Porte de components/dashboard/dashboard.tsx: alguma evidência velha em qualquer ponto do payload. */
export function hasOldEvidence(value: unknown, now: number): boolean {
  if (!value || typeof value !== "object") return false;
  if ("quality" in value && value.quality === "stale") return true;
  if ("validUntil" in value && typeof value.validUntil === "string" && Date.parse(value.validUntil) < now) return true;
  return Object.values(value).some(child => typeof child === "object" && hasOldEvidence(child, now));
}

/** Textos dos estados vazios (os do app e os novos do painel). */
export const emptyTexts = {
  asgard: "Sem dados do hipervisor na coleta atual.",
  storages: "Armazenamento não informado pela origem.",
  signal: "Nenhum alvo Softcom Signal habilitado. Cadastre em Serviços ou defina SIGNAL_API_BASE_URL.",
  problems: "Nenhum problema ativo informado pela origem.",
  problemsStale: "Sem evidência atual de problemas.",
  block: "Este bloco não está disponível na configuração atual.",
  apps: "Nenhuma aplicação destacada no painel.",
  vps: "Nenhuma VPS destacada no painel.",
  criticalResources: "Nenhum recurso crítico destacado.",
} as const;

const defaultProblemOptions = { sortBy: "severity", sortDirection: "desc", visibleRows: 6, severities: [0, 1, 2, 3, 4, 5] } as const;

// ═══════════════════════════════════════════════════════════════════════
// 4. TIPOS DA ENTRADA E DA SAÍDA
// ═══════════════════════════════════════════════════════════════════════

export type PollStatus = "loading" | "ok" | "failed";
export type PollState = { status: PollStatus; lastAttemptAt: string | null; lastSuccessAt?: string | null; error?: string | null };
export type PainelInput = { poll: PollState; result: ReadResult<Overview> | null };
export type ViewMode = "loading" | "failed" | "stale" | "no_data" | "ready";

export type MetricView = { value: number | null; valid: boolean; old: boolean; text: string; note: string; meter: number | null; tone: Tone | null };
type Limits = { warn: number; bad: number };

export type AppView = {
  id: string; name: string; description: string; serviceType: string; critical: boolean; paused: boolean; reason: number | null;
  label: string; tone: Tone; presence: string; presenceTone: Tone; reasonDetail: string | null;
  latency: string; latencyMs: number | null; uptime: string; uptimePct: number | null; uptimeWindow: string;
  certDays: number | null; certText: string | null; certTone: Tone | null;
  strip: Array<Tone | null>; attentionTone: Tone;
};
export type AppsView = {
  up: number; total: number; paused: number; waiting: number; down: number; headline: string; tone: Tone;
  items: AppView[]; emptyText: string | null;
};

export type StorageView = MetricView & { key: string; name: string };
export type VmAttention = { key: string; name: string; state: VirtualMachine["state"]; label: string; tone: Tone; old: boolean };
export type AsgardView = {
  available: boolean; name: string; hostKey: string | null; status: StatusPill; stale: boolean;
  cpu: MetricView; ram: MetricView; fullestStorage: StorageView | null; storages: StorageView[]; storagesCount: number;
  vmsRunning: number; vmsTotal: number; vmsNoState: number; vmsAttention: VmAttention[]; footer: string | null;
  tone: Tone; emptyText: string | null;
};

export type SignalAlert = { id: string; tone: "warn" | "bad"; text: string; proposal: boolean };
export type SignalOther = { id: string; name: string; critical: boolean; enabled: boolean; label: string; tone: Tone };
export type SignalView = {
  available: boolean; id: string | null; name: string | null; description: string | null; critical: boolean | null; paused: boolean;
  state: number | null; label: string; stateTone: Tone; tone: Tone; headline: string; alerts: SignalAlert[];
  outbox: number | null; inbox: number | null; dead: number | null;
  oldestSeconds: number | null; oldestText: string | null; oldestTone: Tone | null;
  queues: SignalQueueRow[]; events: SignalAttentionEvent[];
  workers: string; latency: string; uptime: string; uptimeWindow: string; strip: Array<Tone | null>;
  checkedAt: string | null; ago: string | null; others: SignalOther[]; emptyText: string | null;
};

export type VpsView = {
  id: string; name: string; provider: string; network: string; state: MonitorState; label: string; tone: Tone;
  cpu: number | null; ram: number | null; disk: number | null; cpuText: string; ramText: string; diskText: string;
  uptime: string; uptimeWindow: string; strip: Array<Tone | null>; checkedAt: string | null; ago: string | null;
};

export type CriticalResourceView = {
  id: string; name: string; kind: "Servidor" | "Container"; serviceType: string | null; label: string; tone: Tone;
  machine: string | null; health: { label: string; tone: Tone } | null; cpu: MetricView; ram: MetricView;
};

export type ProblemView = {
  id: string; severity: number; label: string; tone: Tone; visualState: Problem["visualState"];
  resource: string; resourceType: Problem["resource"]["type"]; text: string; original: string | null;
  startedAt: string; ago: string | null; time: string;
};
export type ProblemsMeta = {
  total: number | null; criticalAffected: number | null; criticalAffectedText: string; tone: Tone;
  counts: { bad: number; warn: number; info: number }; emptyText: string | null;
};

export type KpiView = { key: string; label: string; value: number | null; unit?: string; note: string; text: string; foot: string; tone: Tone | null };
export type SummaryView = {
  hostsKnown: number | null; hostsReachable: number | null; vms: number | null; containersRunning: number | null;
  containersStopped: number | null; containersTotal: number | null; problems: number | null; criticalAffected: number | null;
  jobsWaiting: number | null; jobsWaitingOldestSeconds: number | null; criticalAffectedText: string; kpis: KpiView[];
};

export type FreshnessSource = { key: "zabbix" | "aplicacoes" | "signal" | "vps"; label: string; at: string | null; ago: string | null; every: string; note?: string };
export type FreshnessView = {
  tone: Tone; label: string; stale: boolean; tooOld: boolean; ageSeconds: number | null;
  lastUpdated: string | null; lastUpdatedText: string; refreshAfterMs: number; limitMs: number; text: string;
  poll: { status: PollStatus; lastAttemptAt: string | null; text: string };
  sources: FreshnessSource[];
};

export type ReasonSource = "freshness" | "aplicacoes" | "certificados" | "recursos" | "zabbix" | "asgard" | "signal" | "vps";
export type Reason = { tone: Tone; source: ReasonSource; sourceLabel: string; text: string; proposal: boolean; stale: boolean };
export type Verdict = {
  tone: VerdictTone; title: string; subtitle: string; reasons: Reason[]; counts: { bad: number; warn: number };
  countsText?: string; lastReading: boolean; isNewBehavior?: boolean;
};

export type PainelView = {
  mode: ViewMode; nowMs: number; verdict: Verdict; freshness: FreshnessView;
  problems: ProblemView[]; problemsMeta: ProblemsMeta;
  apps: AppsView; asgard: AsgardView; signal: SignalView; vps: VpsView[]; criticalResources: CriticalResourceView[]; summary: SummaryView;
};

// ═══════════════════════════════════════════════════════════════════════
// 5. BLOCOS DO VIEW MODEL
// ═══════════════════════════════════════════════════════════════════════

/** Métrica pronta para a tela. tone null = valor normal; "unknown" = sem leitura válida. */
export function metricView(metric: Metric | undefined, stale: boolean, now: number, limits?: Limits): MetricView {
  const valid = currentMetric(metric, stale, now);
  const value = valid ? metric!.value : null;
  let tone: Tone | null = valid ? null : "unknown";
  // Limites só valem para porcentagem (uma métrica em bytes nunca é comparada com 85/95).
  if (valid && limits && value !== null && metric!.unit === "percent") tone = value >= limits.bad ? "bad" : value >= limits.warn ? "warn" : null;
  return {
    value, valid, old: isOld(metric, stale, now), text: metricValue(metric), note: qualityText(metric, stale, now),
    meter: valid && value !== null && metric!.unit === "percent" ? Math.max(0, Math.min(100, value)) : null, tone,
  };
}
const LOAD_LIMITS: Limits = { warn: HOST_LOAD_WARN_PERCENT, bad: HOST_LOAD_BAD_PERCENT };
const STORAGE_LIMITS: Limits = { warn: STORAGE_WARN_PERCENT, bad: STORAGE_BAD_PERCENT };

function certView(days: number | null): { certDays: number | null; certText: string | null; certTone: Tone | null } {
  if (days === null) return { certDays: null, certText: null, certTone: null };
  // LIMITE DO PAINEL: ≤ CERT_WARN_DAYS vira atenção; vencido vira crítico.
  const certTone: Tone = days <= 0 ? "bad" : days <= CERT_WARN_DAYS ? "warn" : "good";
  const certText = days < 0 ? `Certificado vencido há ${plural(-days, "dia", "dias")}`
    : days === 0 ? "Certificado vence hoje"
      : days === 1 ? "Certificado vence amanhã"
        : `Certificado vence em ${number(days)} dias`;
  return { certDays: days, certText, certTone };
}

// ── Aplicações (sondas) ──
export function buildApps(probes: ProbeCard[], now: number): AppsView {
  const items = [...probes].sort((a, b) => a.displayOrder - b.displayOrder || a.displayName.localeCompare(b.displayName, "pt")).map((p): AppView => {
    const probe = probeStatus(p.reason);
    const status = p.paused ? { label: "Pausado", tone: "unknown" as Tone } : { label: probe.label, tone: probe.tone as Tone };   // probe-card.tsx
    const presence = p.paused ? { label: "Pausado", tone: "unknown" as Tone } : probePresence(p.reason);
    const cert = p.paused ? certView(null) : certView(certRemainingDays(p.certNotAfter, now));
    const certAlert = cert.certTone === "warn" || cert.certTone === "bad";
    return {
      id: p.id, name: p.displayName, description: p.description?.trim() || p.serviceType?.trim() || "Aplicação",
      serviceType: p.serviceType?.trim() || "Aplicação", critical: p.critical, paused: p.paused, reason: p.reason,
      label: status.label, tone: status.tone, presence: presence.label, presenceTone: presence.tone,
      reasonDetail: !p.paused && p.reason !== null && p.reason > 0 ? probeReasonDetail[p.reason] ?? null : null,
      // Pausada ou sem leitura: "—" (o card do app mostraria "sem resposta", que sugere falha).
      latency: p.paused || p.reason === null ? "—" : formatLatency(p.latencyMs), latencyMs: p.latencyMs,
      uptime: formatUptime(p.uptime24h), uptimePct: uptimePercent(p.uptime24h), uptimeWindow: "24 h",
      ...cert,
      strip: stripSlots(p.paused ? [] : p.strip).map(r => r === null ? null : probeStatus(r).tone),
      // Sem leitura da sonda fica cinza: um certificado em dia não pinta de verde o que não foi consultado.
      attentionTone: p.paused ? "unknown" : status.tone === "unknown" ? (certAlert ? cert.certTone! : "unknown") : worstTone([status.tone, cert.certTone]),
    };
  });
  // Ordem da tela: crítico, atenção, sem dados, ok, pausadas; depois a ordem configurada (sort estável).
  const order: Record<Tone, number> = { bad: 0, warn: 1, unknown: 2, info: 3, good: 4 };
  const rank = (item: AppView) => item.paused ? 5 : order[item.attentionTone];
  items.sort((a, b) => rank(a) - rank(b));
  const active = items.filter(item => !item.paused);
  const up = active.filter(item => item.reason !== null && item.reason <= 1).length;   // probePresence "No ar"
  const waiting = active.filter(item => item.reason === null).length;
  return {
    up, total: active.length, paused: items.length - active.length, waiting,
    down: active.filter(item => item.reason !== null && item.reason >= 2).length,
    headline: !active.length ? "Sem aplicações ativas" : waiting === active.length ? "Aguardando a primeira consulta" : `${number(up)} de ${number(active.length)} no ar`,
    tone: active.length ? worstTone(active.map(item => item.attentionTone)) : "unknown",
    items, emptyText: items.length ? null : emptyTexts.apps,
  };
}

// ── ASGARD ──
function storageMetric(metrics: Host["storages"][number]["metrics"]) {
  return metrics.diskUsagePercent ?? metrics.diskUsedBytes;
}
export function buildAsgardView(asgardSummary: AsgardSummary | null, stale: boolean, now: number): AsgardView {
  const host = asgardSummary?.host ?? null;
  const vms = asgardSummary?.vms ?? [];
  if (!host) {
    return {
      available: false, name: "ASGARD", hostKey: null, status: { value: null, label: "Sem dados", tone: "unknown" }, stale,
      cpu: metricView(undefined, stale, now), ram: metricView(undefined, stale, now), fullestStorage: null, storages: [], storagesCount: 0,
      vmsRunning: 0, vmsTotal: 0, vmsNoState: 0, vmsAttention: [], footer: null, tone: "unknown", emptyText: emptyTexts.asgard,
    };
  }
  const hostOld = evidenceExpired(host, stale, now);
  const status = statusPill(host.availability, hostOld);
  const storages: StorageView[] = host.storages.map(s => ({ key: s.key, name: s.name, ...metricView(storageMetric(s.metrics), stale, now, STORAGE_LIMITS) }));
  const fullestStorage = storages.filter(s => s.valid && s.value !== null && s.meter !== null).sort((a, b) => b.value! - a.value!)[0] ?? null;
  // asgard-panel.tsx: contagens do rodapé
  const running = vms.filter(vm => vm.state === "running" && !evidenceExpired(vm, stale, now)).length;
  const noState = vms.filter(vm => vm.state === "unknown" || evidenceExpired(vm, stale, now)).length;
  // Com a coleta inteira velha (stale), todas as VMs ficariam "Desatualizado": a tela mostra só o rodapé.
  const vmsAttention: VmAttention[] = stale ? [] : vms.filter(vm => vm.state !== "running" || evidenceExpired(vm, stale, now)).map(vm => {
    const old = evidenceExpired(vm, stale, now);
    const pill = statusPill(vm.state, old);
    return { key: vm.vmKey, name: vm.displayName ?? vm.name, state: vm.state, label: pill.label, tone: pill.tone, old };
  });
  const cpu = metricView(host.metrics.cpuUsagePercent, stale, now, LOAD_LIMITS);
  const ram = metricView(host.metrics.memoryUsagePercent ?? host.metrics.memoryUsedBytes, stale, now, LOAD_LIMITS);
  return {
    available: true, name: host.displayName ?? host.name, hostKey: host.hostKey, status, stale,
    cpu, ram, fullestStorage, storages, storagesCount: host.storages.length,
    vmsRunning: running, vmsTotal: vms.length, vmsNoState: noState, vmsAttention,
    footer: `${number(running)} em execução de ${number(vms.length)} VMs${noState > 0 ? ` · ${number(noState)} sem estado atual` : ""}`,
    tone: worstTone([status.tone, fullestStorage?.tone, ...vmsAttention.map(vm => vm.tone)]),
    emptyText: host.storages.length ? null : emptyTexts.storages,
  };
}

// ── Signal ──
function queueAgeTone(seconds: number | null): Tone | null {
  if (seconds == null) return null;
  // LIMITE DO PAINEL: idade do item mais antigo (maior entre outbox e inbox).
  return seconds > SIGNAL_QUEUE_AGE_BAD_SECONDS ? "bad" : seconds > SIGNAL_QUEUE_AGE_WARN_SECONDS ? "warn" : "good";
}
function signalFlowTarget(data: Overview | null): SignalTarget | null {
  const flow = data?.blocks?.find(block => block.type === "signal_flow");
  const payload = flow?.data as SignalFlowBlockData | null | undefined;
  return payload && typeof payload === "object" && "target" in payload ? payload.target ?? null : null;
}
type SignalSource = Pick<SignalOverviewCard, "id" | "displayName" | "description" | "state" | "latencyMs" | "activeInstances" | "strip" | "checkedAt">;
export function buildSignalView(data: Overview | null, now: number): SignalView {
  const target = signalFlowTarget(data);
  const cards = data?.signalCards ?? [];
  // Junção por id, nunca pelo índice: o signal_flow traz o primeiro alvo HABILITADO.
  const card = target ? cards.find(c => c.id === target.id) ?? null : cards.find(c => c.enabled) ?? null;
  const src: SignalSource | null = target ?? card;
  const others: SignalOther[] = cards.filter(c => c.id !== src?.id).map(c => ({
    id: c.id, name: c.displayName, critical: c.critical, enabled: c.enabled,
    label: c.enabled ? signalStateLabel(c.state) : "Pausado", tone: c.enabled ? signalStateTone(c.state) : "unknown",
  }));
  if (!src) {
    return {
      available: false, id: null, name: null, description: null, critical: null, paused: false, state: null, label: "Sem dados",
      stateTone: "unknown", tone: "unknown", headline: "Sem dados", alerts: [], outbox: null, inbox: null, dead: null,
      oldestSeconds: null, oldestText: null, oldestTone: null, queues: [], events: [], workers: signalWorkersLabel(null, null),
      latency: "—", uptime: "—", uptimeWindow: "últimos 40 ciclos", strip: stripSlots([]).map(() => null), checkedAt: null, ago: null,
      others, emptyText: emptyTexts.signal,
    };
  }
  const paused = card ? card.enabled === false : false;
  const label = paused ? "Pausado" : signalStateLabel(src.state);   // signal-card.tsx
  const stateTone: Tone = paused ? "unknown" : signalStateTone(src.state);
  const events = target && !paused ? signalAttentionEvents(target) : [];
  const ages = target ? [target.oldestOutboxSeconds, target.oldestInboxSeconds].filter((v): v is number => v != null) : [];
  const oldestSeconds = ages.length ? Math.max(...ages) : null;   // mesma conta do summary.jobsWaitingOldestSeconds
  const oldestTone = paused ? null : queueAgeTone(oldestSeconds);
  const dead = target && !(target.outboxDead == null && target.inboxDead == null) ? (target.outboxDead ?? 0) + (target.inboxDead ?? 0) : null;
  // O classificador só gera os estados 0, 1 e 3: dead letter e fila antiga continuam "Disponível".
  // `alerts` junta o que o estado esconde. Os eventos de idade (outbox-age/inbox-age) ficam em `events`;
  // em `alerts` vale o limite do painel.
  const alerts: SignalAlert[] = paused ? [] : [
    ...(src.state === signalStates.attention ? [{ id: "state", tone: "warn" as const, text: label, proposal: false }] : []),
    ...events.filter(e => e.id !== "outbox-age" && e.id !== "inbox-age").map(e => ({ ...e, proposal: false })),
    ...(oldestTone === "warn" || oldestTone === "bad" ? [{ id: "queue-age", tone: oldestTone, text: `Fila com item parado há ${formatDuration(oldestSeconds)}`, proposal: true }] : []),
  ].sort((a, b) => TONE_RANK[b.tone] - TONE_RANK[a.tone]);
  return {
    available: true, id: src.id, name: src.displayName, description: src.description, critical: card?.critical ?? null, paused,
    state: src.state, label, stateTone,
    tone: worstTone([stateTone, ...alerts.map(alert => alert.tone)]),
    headline: alerts.length ? alerts[0].text : label,
    alerts,
    outbox: target?.outboxPending ?? null, inbox: target?.inboxPending ?? null, dead,
    oldestSeconds, oldestText: oldestSeconds == null ? null : formatOldest(oldestSeconds), oldestTone,
    queues: target && !paused ? signalPipelineRows(target) : [],
    events,
    workers: signalWorkersLabel(src.activeInstances, src.checkedAt), latency: formatLatency(src.latencyMs),
    uptime: signalUptimeLabel(paused ? [] : src.strip), uptimeWindow: "últimos 40 ciclos",
    strip: stripSlots(paused ? [] : src.strip).map(s => s === null ? null : signalStateTone(s)),
    checkedAt: src.checkedAt, ago: relativeTime(src.checkedAt, now),
    others, emptyText: null,
  };
}

// ── VPS ──
export function buildVpsView(list: StandaloneVpsHighlight[], now: number): VpsView[] {
  return list.map(v => {
    // vps-card.tsx
    const availability = vpsAvailability(v.enabled);
    const monitor = vpsMonitorLabel(v.monitorState);
    const label = v.enabled ? monitor?.label ?? availability.label : availability.label;
    const tone: Tone = v.enabled ? monitor?.tone ?? "good" : "unknown";
    const strip = vpsStrip(v.enabled, v.monitorConfigured, v.strip, v.monitorPaused);
    return {
      id: v.id, name: v.name, provider: v.provider ?? "—", network: v.ip || publicVpsNetworkLabel,
      state: v.enabled ? v.monitorState : "inactive", label, tone,
      cpu: v.cpuPercent, ram: v.memoryPercent, disk: v.diskPercent,
      cpuText: percentText(v.cpuPercent), ramText: percentText(v.memoryPercent), diskText: percentText(v.diskPercent),
      uptime: vpsUptimeLabel(strip), uptimeWindow: "últimos 40 ciclos",
      strip: stripSlots(strip).map(r => r === null ? null : vpsReasonTone(r)),
      checkedAt: v.checkedAt, ago: relativeTime(v.checkedAt, now),
    };
  });
}

// ── Recursos críticos destacados ──
/** Recursos de highlightedResources e dos cards do bloco highlighted_resources (por id, sem repetir). */
export function resourcePool(data: Overview | null) {
  const pool = new Map<string, ConfiguredResource>();
  for (const item of data?.highlightedResources ?? []) pool.set(item.id, item);
  for (const block of data?.blocks ?? []) {
    if (block.type !== "highlighted_resources" || !isAvailabilityPanelData(block.data)) continue;
    for (const card of block.data.cards) if (card.kind === "resource" && !pool.has(card.item.id)) pool.set(card.item.id, card.item);
  }
  return pool;
}
export function buildCriticalResources(data: Overview | null, stale: boolean, now: number): CriticalResourceView[] {
  return [...resourcePool(data).values()].filter(item => item.config.critical).sort((a, b) => a.config.displayOrder - b.config.displayOrder).map(item => {
    const availability = serviceAvailability(item, stale, now);
    const resource = item.resource;
    const health = resource && "reference" in resource && item.config.presentation.showHealth ? healthStates[resource.health] ?? null : null;
    return {
      id: item.id, name: item.config.displayName ?? resource?.name ?? item.config.zabbixHostKey,
      kind: item.config.resourceType === "host" ? "Servidor" : "Container", serviceType: item.config.serviceType,
      label: availability.label, tone: asTone(availability.tone), machine: item.linkedVmName ?? null,
      health: health ? { label: health.label, tone: asTone(health.tone) } : null,
      cpu: metricView(item.metrics.cpuUsagePercent, stale, now), ram: metricView(item.metrics.memoryUsagePercent, stale, now),
    };
  });
}

// ── Problemas ──
export function buildProblems(list: Problem[], now: number): ProblemView[] {
  return selectProblems(list, { ...defaultProblemOptions, severities: [...defaultProblemOptions.severities] }).map(p => {
    const severity = severities[p.severity] ?? severities[0];
    return {
      id: p.id, severity: p.severity, label: severity.label, tone: asTone(severity.tone), visualState: p.visualState,
      resource: p.resourceDisplayName ?? p.resource.hostKey, resourceType: p.resource.type,
      text: p.displayDescription ?? p.description,
      original: p.displayDescription && p.displayDescription !== p.description ? p.description : null,
      startedAt: p.startedAt, ago: relativeTime(p.startedAt, now), time: timestamp(p.startedAt),
    };
  });
}

// ── Summary (KPIs de blocks.tsx) ──
export function buildSummary(summary: Summary | null, stale: boolean): SummaryView {
  const s = {
    hostsKnown: summary?.hostsKnown ?? null, hostsReachable: summary?.hostsReachable ?? null, vms: summary?.vms ?? null,
    containersRunning: summary?.containersRunning ?? null, containersStopped: summary?.containersStopped ?? null,
    containersTotal: summary?.containersTotal ?? null, problems: summary?.problems ?? null, criticalAffected: summary?.criticalAffected ?? null,
    jobsWaiting: summary?.jobsWaiting ?? null, jobsWaitingOldestSeconds: summary?.jobsWaitingOldestSeconds ?? null,
  };
  const catalog: Array<Omit<KpiView, "text" | "foot" | "tone"> & { tone?: Tone | null }> = [
    { key: "problems", label: "Problemas ativos", value: s.problems, note: `${number(s.criticalAffected)} recursos críticos afetados` },
    {
      key: "jobs_waiting", label: "Jobs aguardando", value: s.jobsWaiting, unit: "jobs",
      note: s.jobsWaiting == null && s.jobsWaitingOldestSeconds == null ? "Sem alvo Signal" : formatOldest(s.jobsWaitingOldestSeconds),
      tone: s.jobsWaiting == null || stale ? null : s.jobsWaiting > 0 ? "warn" : "good",
    },
    { key: "hosts", label: "Hosts monitorados", value: s.hostsKnown, note: `${number(s.hostsReachable)} alcançáveis · ${number(s.vms)} VMs no hipervisor` },
    { key: "containers_running", label: "Containers em execução", value: s.containersRunning, note: `${number(s.containersTotal)} containers no total` },
    { key: "containers_stopped", label: "Containers parados", value: s.containersStopped, note: "Total informado pela origem" },
  ];
  return {
    ...s,
    criticalAffectedText: number(s.criticalAffected),
    kpis: catalog.map(k => ({
      ...k, text: number(k.value),
      foot: k.key === "jobs_waiting"
        ? k.value === null ? k.note : stale ? "Dados desatualizados" : k.note
        : k.value === null ? "Sem dados da origem" : stale ? "Dados desatualizados" : k.note,
      tone: k.tone ?? null,
    })),
  };
}

// ── Frescor ──
export function buildFreshness(poll: PollState, result: ReadResult<Overview> | null, now: number, signal: SignalView, vps: StandaloneVpsHighlight[]): FreshnessView {
  const refreshAfterMs = result?.refreshAfterMs ?? DEFAULT_REFRESH_AFTER_MS;
  const limitMs = FRESHNESS_MAX_FACTOR * refreshAfterMs;
  const lastUpdated = result?.lastUpdated ?? null;
  const ageMs = lastUpdated ? Math.max(0, now - Date.parse(lastUpdated)) : null;
  const tooOld = ageMs !== null && ageMs > limitMs;
  const failed = poll.status === "failed";
  const loading = poll.status === "loading" && !result;
  let tone: Tone, label: string;
  if (loading) { tone = "unknown"; label = "Carregando"; }
  else if (!result) { tone = "unknown"; label = failed ? "Falha na atualização" : "Sem leitura"; }
  else if (failed) { tone = "warn"; label = "Falha na atualização"; }
  else if (result.stale || tooOld) { tone = "warn"; label = "Desatualizado"; }
  else if (!lastUpdated) { tone = "unknown"; label = "Aguardando coleta"; }
  else { tone = "good"; label = "Atualizado"; }   // COMPORTAMENTO NOVO: o app não tem indicador verde de frescor.
  const vpsLatest = vps.map(v => v.checkedAt).filter((at): at is string => !!at).sort().at(-1) ?? null;
  return {
    tone, label, stale: !!result?.stale, tooOld, ageSeconds: ageMs === null ? null : Math.floor(ageMs / 1000),
    lastUpdated, lastUpdatedText: timestamp(lastUpdated), refreshAfterMs, limitMs,
    text: lastUpdated ? `Zabbix ${relativeTime(lastUpdated, now)}` : loading ? "Carregando monitoramento…" : "Zabbix sem leitura",
    poll: {
      status: poll.status, lastAttemptAt: poll.lastAttemptAt,
      text: failed ? `Falha na última consulta (${relativeTime(poll.lastAttemptAt, now) ?? "agora"})${result ? " · última leitura mantida" : ""}`
        : poll.status === "loading" ? "Consultando…" : `Consulta ${relativeTime(poll.lastAttemptAt, now) ?? "agora"}`,
    },
    sources: [
      { key: "zabbix", label: "Zabbix", at: lastUpdated, ago: relativeTime(lastUpdated, now), every: `a cada ${number(Math.round(refreshAfterMs / 1000))} s` },
      { key: "aplicacoes", label: "Aplicações", at: null, ago: null, every: SOURCE_INTERVAL_TEXT, note: "O overview não traz o horário da consulta" },
      { key: "signal", label: "Signal", at: signal.checkedAt, ago: relativeTime(signal.checkedAt, now), every: SOURCE_INTERVAL_TEXT },
      { key: "vps", label: "VPS", at: vpsLatest, ago: relativeTime(vpsLatest, now), every: SOURCE_INTERVAL_TEXT },
    ],
  };
}

// ── Motivos do veredito ──
export const SOURCE_LABELS: Record<ReasonSource, string> = {
  freshness: "Atualização", aplicacoes: "Aplicações", certificados: "Certificados", recursos: "Recursos críticos",
  zabbix: "Problemas Zabbix", asgard: "ASGARD", signal: "Signal", vps: "VPS",
};

type ReasonInput = {
  ready: boolean; stale: boolean; apps: AppsView; criticalResources: CriticalResourceView[]; summary: SummaryView;
  problems: ProblemView[]; asgard: AsgardView; signal: SignalView; vps: VpsView[]; hasCriticalConfigured: boolean;
};
/**
 * Motivos do veredito, do mais grave para o menos grave. `proposal` marca as regras
 * que não existem no app (limites do painel).
 */
export function collectReasons({ ready, stale, apps, criticalResources, summary, problems, asgard, signal, vps, hasCriticalConfigured }: ReasonInput): Reason[] {
  const reasons: Reason[] = [];
  const push = (tone: Tone, source: ReasonSource, text: string, extra: { proposal?: boolean; stale?: boolean } = {}) =>
    reasons.push({ tone, source, sourceLabel: SOURCE_LABELS[source], text, proposal: !!extra.proposal, stale: !!extra.stale });

  // Aplicações: o tom do ITEM segue o app (≥3 é bad). Só o peso no veredito pondera por `critical`.
  for (const app of apps.items) {
    if (app.paused || app.reason === null) continue;
    const detail = app.reasonDetail ? ` (${app.reasonDetail})` : "";
    if (app.reason >= 3) push(app.critical ? "bad" : "warn", "aplicacoes", `${app.name} · ${app.label}${detail}`);
    else if (app.reason === 1) push("warn", "aplicacoes", `${app.name} · ${app.label} · ${app.latency}`);
    else if (app.reason === 2) push("warn", "aplicacoes", `${app.name} · ${app.label}`);
    if (app.certTone === "warn" || app.certTone === "bad") push(app.certTone, "certificados", `${app.name} · ${app.certText}`, { proposal: true });
  }

  // Zabbix: só com leitura (availability ready). Com stale, os motivos são da última leitura.
  if (ready) {
    const badCritical = criticalResources.filter(r => r.tone === "bad");
    for (const r of badCritical) push("bad", "recursos", `${r.name} · ${r.label}`, { stale });
    const affected = summary.criticalAffected;
    // criticalAffected já explicado pelos recursos listados: não repete.
    if (affected !== null && affected > badCritical.length) push("bad", "recursos", plural(affected, "recurso crítico afetado", "recursos críticos afetados"), { stale });
    if (affected === null && hasCriticalConfigured) push("warn", "recursos", "Recursos críticos sem estado atual", { stale });
    for (const p of problems) {
      if (p.severity >= 4) push("bad", "zabbix", `${p.label} · ${p.resource} — ${p.text}`, { stale });
      else if (p.severity >= 2) push("warn", "zabbix", `${p.label} · ${p.resource} — ${p.text}`, { stale });
    }
    if (asgard.available && asgard.status.value === "unreachable" && asgard.status.tone === "bad") push("bad", "asgard", `${asgard.name} · Indisponível`);
    for (const vm of asgard.vmsAttention) {
      if (vm.state === "stopped" || vm.state === "paused") push("warn", "asgard", `VM ${vm.name} · ${vm.label}`);
    }
    for (const s of asgard.storages) {
      if (s.tone === "bad" || s.tone === "warn") push(s.tone, "asgard", `Storage ${s.name} em ${s.text}`, { proposal: true });
    }
  }

  // Signal: estado 1, eventos de signalAttentionEvents e idade da fila (limite do painel), já reunidos em signal.alerts.
  if (signal.available) {
    for (const alert of signal.alerts) push(alert.tone, "signal", `${signal.name} · ${alert.text}`, { proposal: alert.proposal });
  }

  // VPS: "Fora do ar" é bad no app (vps/labels.ts) e no veredito.
  for (const v of vps) if (v.state === "down") push("bad", "vps", `${v.name} · ${v.label}`);

  // Mais graves primeiro; a ordem de inserção desempata.
  return reasons.map((r, i) => [r, i] as const).sort((a, b) => TONE_RANK[b[0].tone] - TONE_RANK[a[0].tone] || a[1] - b[1]).map(([r]) => r);
}

/**
 * Veredito geral. NÃO EXISTE NO APP: é regra do painel.
 * Precedência: sem leitura (cinza) → falha do poll (âmbar) → stale (âmbar) →
 * availability ≠ ready (cinza) → crítico (vermelho) → atenção (âmbar) → evidência velha (cinza) → verde.
 */
export function buildVerdict({ poll, result, now, freshness, reasons, partial }: {
  poll: PollState; result: ReadResult<Overview> | null; now: number; freshness: FreshnessView; reasons: Reason[]; partial: boolean;
}): Verdict {
  const bad = reasons.filter(r => r.tone === "bad").length;
  const warn = reasons.filter(r => r.tone === "warn").length;
  const counts = { bad, warn };
  const countsText = [bad ? plural(bad, "crítico", "críticos") : null, warn ? `${number(warn)} em atenção` : null].filter(Boolean).join(" · ");
  const freshnessReason = (text: string): Reason => ({ tone: "warn", source: "freshness", sourceLabel: SOURCE_LABELS.freshness, text, proposal: false, stale: false });

  if (!result) {
    // Sem nenhuma leitura fica cinza, mesmo com falha (o app usaria âmbar aqui).
    return poll.status === "failed"
      ? { tone: "unknown", title: "Falha na atualização", subtitle: "Ainda não foi possível obter uma leitura. Tente novamente.", reasons: [], counts, lastReading: false }
      : { tone: "unknown", title: "Carregando monitoramento", subtitle: "Os indicadores serão exibidos quando houver evidência disponível.", reasons: [], counts, lastReading: false };
  }
  if (poll.status === "failed") {
    return {
      tone: "warn", title: "Falha na atualização",
      subtitle: "A última leitura foi mantida. Os valores não representam confirmação do estado atual.",
      reasons: [freshnessReason(`Sem resposta do servidor · última leitura ${relativeTime(result.lastUpdated, now) ?? "sem horário"}`), ...reasons],
      counts, countsText, lastReading: true,
    };
  }
  if (result.stale || freshness.tooOld) {
    const ago = relativeTime(result.lastUpdated, now);
    return {
      tone: "warn", title: "Dados desatualizados",
      subtitle: ago ? `Última leitura do Zabbix ${ago}. Os valores podem não representar o estado atual.` : "Os valores podem não representar o estado atual.",
      reasons: [freshnessReason(ago ? `Coleta do Zabbix sem atualização ${ago}` : "Coleta do Zabbix sem atualização"), ...reasons],
      counts, countsText, lastReading: true,
    };
  }
  if (result.availability !== "ready") {
    return { tone: "unknown", title: "Aguardando dados do monitoramento", subtitle: "Os indicadores serão exibidos quando houver evidência disponível.", reasons, counts, countsText, lastReading: false };
  }
  if (bad) return { tone: "bad", title: "Há itens críticos", subtitle: countsText, reasons, counts, countsText, lastReading: false };
  if (warn) return { tone: "warn", title: "A operação requer atenção", subtitle: countsText, reasons, counts, countsText, lastReading: false };
  if (partial) {
    // Itens velhos nunca aparecem verdes: sem alerta, mas com evidência vencida, fica cinza como no app.
    return { tone: "unknown", title: "Há evidências desatualizadas", subtitle: "Confira a data e a qualidade de cada amostra.", reasons, counts, countsText, lastReading: false };
  }
  // ─── COMPORTAMENTO NOVO ─── O app NUNCA pinta de verde: com tudo OK, a faixa de "/"
  // fica cinza ("unknown") com "Monitoramento atualizado" (components/dashboard/dashboard.tsx).
  // O verde é decisão do painel do tablet.
  return { tone: "good", title: "Tudo operando normalmente", subtitle: "Nenhum alerta em aplicações, Zabbix, Signal e VPS", reasons, counts, countsText: "", lastReading: false, isNewBehavior: true };
}

// ═══════════════════════════════════════════════════════════════════════
// 6. toView
// ═══════════════════════════════════════════════════════════════════════

/** View model da tela a partir do estado do poll e do último ReadResult<Overview> mantido. */
export function toView(input: PainelInput, nowMs: number): PainelView {
  const now = nowMs;
  const poll = input.poll;
  const result = input.result;
  const data = result?.data ?? null;
  const stale = !!result?.stale;
  const ready = result?.availability === "ready";

  const apps = buildApps(data?.externalServices ?? [], now);
  const asgard = buildAsgardView(data?.asgardSummary ?? null, stale, now);
  const signal = buildSignalView(data, now);
  const vps = buildVpsView(data?.standaloneVps ?? [], now);
  const criticalResources = buildCriticalResources(data, stale, now);
  const problems = buildProblems(data?.problems ?? [], now);
  const summary = buildSummary(data?.summary ?? null, stale);
  const freshness = buildFreshness(poll, result, now, signal, data?.standaloneVps ?? []);
  const hasCriticalConfigured = [...resourcePool(data).values()].some(r => r.config.critical);
  const reasons = result ? collectReasons({ ready, stale, apps, criticalResources, summary, problems, asgard, signal, vps, hasCriticalConfigured }) : [];
  const partial = !!result && hasOldEvidence(result.data, now);
  const verdict = buildVerdict({ poll, result, now, freshness, reasons, partial });

  const mode: ViewMode = !result ? (poll.status === "failed" ? "failed" : "loading")
    : poll.status === "failed" ? "failed" : stale ? "stale" : !ready ? "no_data" : "ready";

  return {
    mode, nowMs: now, verdict, freshness,
    problems,
    problemsMeta: {
      total: summary.problems, criticalAffected: summary.criticalAffected, criticalAffectedText: summary.criticalAffectedText,
      tone: worstTone(problems.map(p => p.tone)),
      counts: { bad: problems.filter(p => p.tone === "bad").length, warn: problems.filter(p => p.tone === "warn").length, info: problems.filter(p => p.tone === "info").length },
      emptyText: problems.length ? null : !result ? null : stale || !ready ? emptyTexts.problemsStale : emptyTexts.problems,
    },
    apps, asgard, signal, vps, criticalResources, summary,
  };
}

/** Veredito sem confirmação: falha com leitura mantida, ou Zabbix velho. */
export function isUnconfirmed(view: PainelView) { return view.verdict.lastReading && view.verdict.tone === "warn"; }
/** O veredito mostra as contagens (crítico/atenção) só com leitura confirmada. */
export function isCounted(view: PainelView) { return view.mode === "ready" && !isUnconfirmed(view) && (view.verdict.tone === "bad" || view.verdict.tone === "warn"); }
