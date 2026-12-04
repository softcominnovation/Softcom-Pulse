import test from "node:test";
import assert from "node:assert/strict";
import { buildDemoOverview } from "../lib/server/monitoring/demo-data.ts";
import { emptySummary } from "../lib/monitoring/contracts.ts";
import {
  buildProblems, isCounted, isUnconfirmed, metricView, percentText, relativeTime, STORAGE_BAD_PERCENT, toView,
} from "../lib/painel/view.ts";
import { areas, demote, durParts, isHeld, pctParts, quiet, reasons, rowCounts, rows, sinceParts, trailingBad, vmsFooter } from "../lib/painel/rows.ts";

const SEC = 1000, MIN = 60 * SEC;
const iso = (now, offsetMs = 0) => new Date(now + offsetMs).toISOString();
const clone = value => structuredClone(value);
const ok = now => ({ status: "ok", lastAttemptAt: iso(now, -2 * SEC), lastSuccessAt: iso(now, -2 * SEC), error: null });

/** Demo do app sem alertas: a sonda lenta vira normal e só fica o problema de Informação. */
function normalResult() {
  const result = clone(buildDemoOverview());
  for (const probe of result.data.externalServices) probe.reason = 0;
  result.data.problems = result.data.problems.filter(problem => problem.severity < 2);
  result.data.summary.problems = result.data.problems.length;
  for (const block of result.data.blocks) if (block.type === "problems") block.data = result.data.problems;
  return result;
}

/** Variação degradada, montada a partir da demo: alertas em todas as origens. */
function degradedResult(now) {
  const result = normalResult();
  const data = result.data;
  const critical = data.externalServices.find(probe => probe.critical);
  critical.reason = 5;
  critical.latencyMs = null;
  critical.strip = [...critical.strip.slice(0, 34), 5, 5, 5, 5, 5, 5];
  const slow = data.externalServices.find(probe => !probe.critical);
  slow.reason = 1;
  slow.latencyMs = 2730;
  data.standaloneVps[1].monitorState = "down";
  data.standaloneVps[1].cpuPercent = null;
  data.standaloneVps[1].strip = [...data.standaloneVps[1].strip.slice(0, 37), 5, 5, 5];
  const host = data.asgardSummary.host;
  host.storages[0].metrics.diskUsagePercent.value = STORAGE_BAD_PERCENT + 1;
  data.asgardSummary.vms[3].state = "stopped";
  const db = data.highlightedResources.find(item => item.config.critical && item.config.resourceType === "host" && item.config.zabbixHostKey !== "ASGARD");
  db.resource.availability = "unreachable";
  data.summary.criticalAffected = 1;
  data.problems.push(
    { id: "p-old-disaster", resource: { type: "host", hostKey: db.config.zabbixHostKey, reference: null }, resourceDisplayName: db.config.displayName,
      description: "Unavailable by ICMP ping", displayDescription: "Indisponível por ping ICMP", severity: 5, visualState: "critical", startedAt: iso(now, -40 * MIN) },
    { id: "p-new-disaster", resource: { type: "vm", hostKey: "ASGARD", reference: data.asgardSummary.vms[3].vmKey }, resourceDisplayName: data.asgardSummary.vms[3].name,
      description: "VM não está em execução", severity: 5, visualState: "critical", startedAt: iso(now, -5 * MIN) },
    { id: "p-average", resource: { type: "host", hostKey: "ASGARD", reference: null }, description: "Storage acima de 90%", severity: 3, visualState: "warning", startedAt: iso(now, -50 * MIN) },
  );
  data.summary.problems = data.problems.length;
  data.blocks.push({
    blockId: "00000000-0000-4000-8000-000000000199", type: "signal_flow", availability: "ready", stale: false, lastUpdated: iso(now, -14 * SEC),
    data: { target: {
      ...data.signalCards[0], outboxPending: 37, inboxPending: 6, outboxDead: 3, inboxDead: 0, oldestOutboxSeconds: 184, oldestInboxSeconds: 41,
      checks: { database: "up", redis: "up", objectStorage: "up" },
    } },
  });
  return result;
}

function staleResult(now) {
  const result = normalResult();
  result.stale = true;
  result.lastUpdated = iso(now, -6 * MIN);
  return result;
}

function noDataResult() {
  const result = normalResult();
  result.availability = "no_data";
  result.lastUpdated = null;
  result.data.summary = emptySummary();
  result.data.problems = [];
  result.data.asgardSummary = { host: null, vms: [] };
  for (const probe of result.data.externalServices) Object.assign(probe, { reason: null, latencyMs: null, uptime24h: null, strip: [], certNotAfter: null });
  for (const vps of result.data.standaloneVps) Object.assign(vps, { monitorState: "pending", cpuPercent: null, memoryPercent: null, diskPercent: null, checkedAt: null, strip: [] });
  for (const block of result.data.blocks) Object.assign(block, { availability: "no_data", lastUpdated: null });
  return result;
}

test("normal: sem alertas, o veredito fica verde (comportamento novo do painel)", () => {
  const now = Date.now();
  const input = { poll: ok(now), result: normalResult() };
  const view = toView(input, now);
  assert.equal(view.mode, "ready");
  assert.equal(view.verdict.tone, "good");
  assert.equal(view.verdict.title, "Tudo operando normalmente");
  assert.equal(view.verdict.isNewBehavior, true);
  assert.equal(view.verdict.reasons.length, 0);
  assert.equal(view.freshness.tone, "good");
  assert.equal(view.freshness.label, "Atualizado");
  assert.equal(isUnconfirmed(view), false);
  const list = rows(view, input);
  assert.equal(list.length, 0);
  assert.equal(quiet(view, list), "Nada exige sua atenção agora.");
  const strip = areas(view, input);
  assert.deepEqual(strip.map(area => area.key), ["apps", "recursos", "zabbix", "asgard", "signal", "vps"]);
  assert.ok(strip.every(area => !area.old));
  assert.equal(strip.find(area => area.key === "apps").tone, "good");
  assert.equal(strip.find(area => area.key === "zabbix").n[0].v, "1");
});

test("degradado: crítico vermelho, linhas agrupadas por objeto e contagens coerentes", () => {
  const now = Date.now();
  const input = { poll: ok(now), result: degradedResult(now) };
  const view = toView(input, now);
  assert.equal(view.verdict.tone, "bad");
  assert.equal(view.verdict.title, "Há itens críticos");
  assert.equal(isCounted(view), true);
  const sources = new Set(view.verdict.reasons.map(reason => reason.source));
  for (const source of ["aplicacoes", "recursos", "zabbix", "asgard", "signal", "vps"]) assert.ok(sources.has(source), source);
  // Motivos ordenados do mais grave para o menos grave.
  const ranks = view.verdict.reasons.map(reason => ({ bad: 2, warn: 1 })[reason.tone] ?? 0);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => b - a));
  // reasons() espelha collectReasons: a contagem bate com o veredito.
  const objectReasons = reasons(view, input);
  assert.equal(objectReasons.length, view.verdict.reasons.length);
  assert.equal(objectReasons.filter(item => item.part.tone === "bad").length, view.verdict.counts.bad);
  assert.equal(objectReasons.filter(item => item.part.tone === "warn").length, view.verdict.counts.warn);
  const list = rows(view, input);
  assert.ok(list.length < objectReasons.length, "motivos do mesmo objeto viram uma linha só");
  assert.ok(list.findIndex(row => row.tone === "warn") > list.findLastIndex(row => row.tone === "bad"));
  const counts = rowCounts(list);
  assert.ok(counts.bad > 0 && counts.warn > 0);
  // O servidor crítico fora do ar junta o estado do recurso e o problema Desastre.
  const db = list.find(row => row.obj.meta.startsWith("Recurso crítico · Servidor"));
  assert.ok(db.parts.some(part => part.src === "recursos") && db.parts.some(part => part.src === "zabbix"));
  assert.equal(db.open.kind, "obj");
  // A VM parada junta o problema e o estado no hipervisor.
  const vm = list.find(row => row.obj.key.startsWith("vm:"));
  assert.equal(vm.tone, "bad");
  assert.ok(vm.parts.some(part => part.text.startsWith("Estado no hipervisor")));
  // A aplicação crítica em timeout mostra as falhas seguidas no fim da faixa.
  const app = list.find(row => row.obj.key.startsWith("app:") && row.tone === "bad");
  assert.deepEqual(app.metric, { parts: [{ v: "6" }], cap: "falhas seguidas" });
  // Signal: dead letter e fila antiga entram mesmo com estado "Disponível".
  assert.equal(view.signal.label, "Disponível");
  assert.deepEqual(view.signal.alerts.map(alert => alert.id), ["queue-age", "dlq"]);
  assert.equal(view.signal.oldestTone, "bad");
  assert.equal(view.asgard.fullestStorage.tone, "bad");
  const strip = areas(view, input);
  assert.equal(strip.find(area => area.key === "vps").tone, "bad");
  assert.match(strip.find(area => area.key === "vps").sub, /Fora do ar/);
  assert.equal(strip.find(area => area.key === "signal").unit, "mais antigo");
});

test("problemas: severidade decrescente, depois o mais recente", () => {
  const now = Date.now();
  const problem = (id, severity, agoMs) => ({ id, resource: { type: "host", hostKey: "h", reference: null }, description: id, severity, visualState: "info", startedAt: iso(now, -agoMs) });
  const list = buildProblems([problem("a", 2, 1 * MIN), problem("b", 5, 30 * MIN), problem("c", 5, 2 * MIN), problem("d", 0, 0), problem("e", 4, 3 * MIN)], now);
  assert.deepEqual(list.map(item => item.id), ["c", "b", "e", "a", "d"]);
  assert.deepEqual(list.map(item => item.label), ["Desastre", "Desastre", "Alta", "Atenção", "Não classificado"]);
  assert.equal(list[0].ago, "há 2 min");
  const view = toView({ poll: ok(now), result: degradedResult(now) }, now);
  assert.deepEqual(view.problems.slice(0, 2).map(item => item.id), ["p-new-disaster", "p-old-disaster"]);
});

test("desatualizado: âmbar com \"Dados desatualizados\" e sem contagem confirmada", () => {
  const now = Date.now();
  const input = { poll: ok(now), result: staleResult(now) };
  const view = toView(input, now);
  assert.equal(view.mode, "stale");
  assert.equal(view.verdict.tone, "warn");
  assert.equal(view.verdict.title, "Dados desatualizados");
  assert.equal(view.verdict.lastReading, true);
  assert.equal(isUnconfirmed(view), true);
  assert.equal(isCounted(view), false);
  assert.equal(view.verdict.reasons[0].source, "freshness");
  assert.equal(view.freshness.label, "Desatualizado");
  assert.equal(view.problemsMeta.emptyText, null);
  const strip = areas(view, input);
  assert.equal(strip.find(area => area.key === "zabbix").old, true);
  assert.equal(strip.find(area => area.key === "zabbix").n[0].v, "—");
  assert.ok(strip.filter(area => ["recursos", "zabbix", "asgard"].includes(area.key)).every(area => area.tone === "unknown"));
  // Sem stale no envelope, a leitura também vence depois de 2 × refreshAfterMs.
  const old = normalResult();
  old.lastUpdated = iso(now, -3 * old.refreshAfterMs);
  const late = toView({ poll: ok(now), result: old }, now);
  assert.equal(late.freshness.tooOld, true);
  assert.equal(late.verdict.title, "Dados desatualizados");
});

test("sem dados: cinza, e nulo nunca vira 0", () => {
  const now = Date.now();
  const input = { poll: ok(now), result: noDataResult() };
  const view = toView(input, now);
  assert.equal(view.mode, "no_data");
  assert.equal(view.verdict.tone, "unknown");
  assert.equal(view.verdict.title, "Aguardando dados do monitoramento");
  assert.equal(view.summary.criticalAffected, null);
  assert.equal(view.summary.criticalAffectedText, "—");
  assert.ok(view.summary.kpis.filter(kpi => kpi.key !== "jobs_waiting").every(kpi => kpi.text === "—" && kpi.foot === "Sem dados da origem"));
  assert.equal(view.problemsMeta.total, null);
  assert.equal(view.problemsMeta.emptyText, "Sem evidência atual de problemas.");
  assert.equal(view.asgard.available, false);
  assert.equal(view.apps.headline, "Aguardando a primeira consulta");
  assert.ok(view.vps.every(item => item.cpuText === "—" && item.uptime === "—"));
  const strip = areas(view, input);
  for (const key of ["apps", "zabbix", "asgard", "vps"]) assert.equal(strip.find(area => area.key === key).n[0].v, "—", key);
  assert.equal(quiet(view, rows(view, input)), "Ainda não há leitura para avaliar.");
});

test("nulo nunca vira 0 nos contadores e métricas", () => {
  const now = Date.now();
  const result = normalResult();
  result.data.summary.criticalAffected = null;
  result.data.summary.jobsWaiting = null;
  result.data.summary.jobsWaitingOldestSeconds = null;
  const input = { poll: ok(now), result };
  const view = toView(input, now);
  assert.equal(view.summary.criticalAffectedText, "—");
  assert.equal(view.summary.kpis.find(kpi => kpi.key === "jobs_waiting").text, "—");
  assert.equal(view.summary.kpis.find(kpi => kpi.key === "jobs_waiting").foot, "Sem alvo Signal");
  // Críticos configurados sem estado atual viram atenção, não "0 afetados".
  assert.equal(view.verdict.tone, "warn");
  assert.ok(view.verdict.reasons.some(reason => reason.text === "Recursos críticos sem estado atual"));
  assert.equal(areas(view, input).find(area => area.key === "recursos").sub, "Afetados no Zabbix: —");
  assert.equal(percentText(null), "—");
  assert.equal(percentText(0), "0%");
  const missing = metricView({ value: null, unit: "percent", observedAt: null, quality: "missing", validUntil: null }, false, now);
  assert.deepEqual([missing.value, missing.valid, missing.meter, missing.text, missing.tone], [null, false, null, "Sem dados", "unknown"]);
  const zero = metricView({ value: 0, unit: "percent", observedAt: iso(now, -SEC), quality: "fresh", validUntil: iso(now, MIN) }, false, now);
  assert.deepEqual([zero.value, zero.valid, zero.meter, zero.text], [0, true, 0, "0%"]);
  // Limites só valem para porcentagem: bytes nunca são comparados com 85/95.
  const bytes = metricView({ value: 4096, unit: "bytes", observedAt: iso(now, -SEC), quality: "fresh", validUntil: iso(now, MIN) }, false, now, { warn: 85, bad: 95 });
  assert.equal(bytes.tone, null);
});

test("falha do poll com a leitura mantida: âmbar não confirmado e nada verde", () => {
  const now = Date.now();
  const input = {
    poll: { status: "failed", lastAttemptAt: iso(now, -4 * SEC), lastSuccessAt: iso(now, -95 * SEC), error: "Sem resposta do servidor" },
    result: normalResult(),
  };
  const view = toView(input, now);
  assert.equal(view.mode, "failed");
  assert.equal(view.verdict.tone, "warn");
  assert.equal(view.verdict.title, "Falha na atualização");
  assert.equal(view.verdict.subtitle, "A última leitura foi mantida. Os valores não representam confirmação do estado atual.");
  assert.equal(isUnconfirmed(view), true);
  assert.equal(isCounted(view), false);
  assert.equal(isHeld(view, input), true);
  assert.equal(view.freshness.label, "Falha na atualização");
  assert.match(view.freshness.poll.text, /última leitura mantida/);
  const strip = areas(view, input);
  assert.ok(strip.every(area => area.old));
  assert.ok(strip.every(area => area.tone !== "good" && area.tone !== "info"));
  assert.match(strip.find(area => area.key === "apps").sub, /^Última leitura · /);
  assert.equal(quiet(view, rows(view, input)), "Nenhum alerta na última leitura mantida.");
  // Sem nenhuma leitura, a falha fica cinza.
  const empty = toView({ poll: { status: "failed", lastAttemptAt: iso(now, -SEC) }, result: null }, now);
  assert.equal(empty.verdict.tone, "unknown");
  assert.equal(empty.mode, "failed");
  const loading = toView({ poll: { status: "loading", lastAttemptAt: null }, result: null }, now);
  assert.equal(loading.mode, "loading");
  assert.equal(loading.verdict.title, "Carregando monitoramento");
});

test("evidência vencida sem alerta fica cinza, nunca verde", () => {
  const now = Date.now();
  const result = normalResult();
  result.data.asgardSummary.vms[0].evidence.validUntil = iso(now, -MIN);
  const view = toView({ poll: ok(now), result }, now);
  assert.equal(view.verdict.tone, "unknown");
  assert.equal(view.verdict.title, "Há evidências desatualizadas");
});

test("auxiliares de relance", () => {
  const now = Date.now();
  assert.equal(demote("good", true), "unknown");
  assert.equal(demote("info", true), "unknown");
  assert.equal(demote("bad", true), "bad");
  assert.equal(demote("good", false), "good");
  assert.deepEqual(durParts(184), [{ v: "3", u: "min" }, { v: "4", u: "s" }]);
  assert.deepEqual(durParts(null), [{ v: "—" }]);
  assert.deepEqual(sinceParts(iso(now, -18 * MIN), now), [{ v: "18", u: "min" }]);
  assert.deepEqual(sinceParts(iso(now, -26 * 60 * MIN), now), [{ v: "1", u: "dia" }]);
  assert.deepEqual(pctParts("91,3%"), [{ v: "91,3", u: "%" }]);
  assert.equal(trailingBad(["good", "bad", "bad", null, null]), 2);
  assert.equal(trailingBad(["bad", "good"]), 0);
  assert.equal(relativeTime(iso(now, -3 * SEC), now), "agora");
  assert.equal(relativeTime(null, now), null);
  const noState = { available: true, vmsTotal: 3, vmsRunning: 0, vmsNoState: 3, footer: "0 em execução de 3 VMs · 3 sem estado atual" };
  assert.equal(vmsFooter(noState), "— em execução · 3 VMs sem estado atual");
});
