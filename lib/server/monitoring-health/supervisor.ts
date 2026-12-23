import "server-only";
import { createHash } from "node:crypto";
import { integrityAsgardRef, integrityInventoryKey, integrityMessageCodes, integrityRules, integritySettingKey, integrityWorkerKey, integrityWorkerLabels, integrityWorkers, type IntegrityConfig, type IntegrityRule, type IntegrityWorker } from "../../notifications/integrity.ts";
import { getDatabase } from "../database.ts";
import { notificationTargets, type NotificationTarget } from "../notifications/targets.ts";
import { safelyRecordNotifications, type NotificationObservation } from "../notifications/engine.ts";
import { notificationTransaction } from "../notifications/database.ts";
import { integrityTargetId, readIntegrityConfig, registerIntegrityTargets, type Evidence, type IntegrityInventory, type IntegrityResource, type SyntheticTarget, type WorkerHeartbeat } from "./store.ts";

type HealthState = NotificationObservation["observation"]["state"];
type Finding = { rule: IntegrityRule; key: string; name: string; state: HealthState; observedAt: number; fingerprint: string; lastEvidence: number; reason: string; refs: string[]; affectedNames?: string[]; targetRef?: string };
type WebhookHealth = { active: boolean; terminalAt: number; deliveredAt: number; backlogAt: number; outcome: string | null; generation?: string };
export type IntegrityInputs = { config: IntegrityConfig; inventory: IntegrityInventory | null; workers: Partial<Record<IntegrityWorker, WorkerHeartbeat>>; webhook: WebhookHealth; targets: NotificationTarget[]; now: number; asgardHostKey?: string };

const apiFailures = new Set(["zabbix_unavailable", "zabbix_response_invalid", "zabbix_configuration_missing", "zabbix_version_unsupported", "zabbix_busy", "zabbix_cancelled"]);
const enabledTarget = (target: NotificationTarget) => target.enabled && target.critical;
const safeReason = (reason: string | null | undefined, fallback: string) => reason && /^[a-z_]{1,80}$/.test(reason) ? reason : fallback;

export function evaluateIntegrity(input: IntegrityInputs): Finding[] {
  const { config, inventory, workers, webhook, now } = input;
  const rules = config.settings.rules;
  const findings: Finding[] = [];
  const targetByRef = new Map(input.targets.map(target => [target.ref, target]));
  const start = (rule: IntegrityRule) => config.since[rule] ?? now;
  const grace = (rule: IntegrityRule) => rules[rule].toleranceSeconds * 1000;
  const overdue = (rule: IntegrityRule, since: number) => now >= Math.max(start(rule), since) + grace(rule);
  const refs = (rows: IntegrityResource[]) => [...new Set(rows.flatMap(row => row.refs))].filter(ref => ref === integrityAsgardRef || targetByRef.get(ref)?.enabled);
  const add = (rule: IntegrityRule, key: string, name: string, state: HealthState, sample: number, reason: string, affected: string[] = [], names?: string[], targetRef?: string, lastEvidence = sample) => {
    if (!rules[rule].enabled) return;
    const observedAt = sample > 0 && sample <= now ? sample : now;
    const affectedFingerprint = state === "unavailable" ? createHash("sha256").update(JSON.stringify([affected.slice().sort(), names?.slice().sort()])).digest("hex").slice(0, 16) : "";
    findings.push({ rule, key, name, state, observedAt, fingerprint: `${state}:${state === "unavailable" ? 0 : sample}:${reason}:${affectedFingerprint}`, lastEvidence, reason, refs: affected, affectedNames: names, targetRef });
  };
  const evidenceState = (rule: IntegrityRule, evidence: Evidence): HealthState => {
    if (evidence.state === "suppressed") return "suppressed";
    if (evidence.state === "current" && evidence.validUntil > now) return "healthy";
    if (evidence.state === "down" && evidence.validUntil > now) return overdue(rule, evidence.failedSince ?? evidence.observedAt) ? "unavailable" : "unknown";
    return now >= evidence.validUntil && overdue(rule, evidence.observedAt || start(rule)) ? "unavailable" : "unknown";
  };
  const collector = workers.collector;
  const rows = [...(inventory?.hosts ?? []), ...(inventory?.storages ?? [])].filter(row => row.evidence.state !== "suppressed" && (row.evidence.observedAt || row.refs.length));
  const configuredZabbix = input.targets.filter(target => target.enabled && (target.kind === "resource" || target.kind === "storage"));
  const allRefs = rows.length ? refs(rows) : [...configuredZabbix.map(target => target.ref), ...(input.asgardHostKey && !configuredZabbix.some(target => target.identity.hostKey === input.asgardHostKey) ? [integrityAsgardRef] : [])];
  const allNames = rows.length ? rows.map(row => row.name) : configuredZabbix.map(target => target.label);
  const collectorFailed = !!collector?.error && overdue("zabbix", collector.failedSince || collector.checkedAt);
  const isApiFailure = !!collector?.error && apiFailures.has(collector.error);
  const apiDown = isApiFailure && collectorFailed;
  const collectorToken = collector?.checkedAt ?? 0;
  add("zabbix", "api", "Zabbix", apiDown ? "unavailable" : collector?.lastSuccess && !collector.error ? "healthy" : "unknown", collectorToken, apiDown ? safeReason(collector?.error, "zabbix_unavailable") : "zabbix_api", allRefs, allNames, undefined, collector?.lastSuccess ?? 0);

  const collectorStopped = overdue("worker", collector?.lastSuccess || collector?.failedSince || collector?.checkedAt || start("worker"));
  const originUnavailable = !!collector?.error || collectorStopped || !inventory || now - inventory.checkedAt > Math.max(120000, grace("collection"));
  const staleHosts = rows.filter(row => evidenceState("collection", row.evidence) === "unavailable");
  const failedProxies = new Set<string>();
  for (const proxy of inventory?.proxies ?? []) {
    const state = originUnavailable || proxy.lastAccess > now ? "unknown" : overdue("proxy", proxy.lastAccess || start("proxy")) ? "unavailable" : proxy.lastAccess ? "healthy" : "unknown";
    if (state === "unavailable" && rules.proxy.enabled) failedProxies.add(proxy.id);
    add("proxy", proxy.id, `Proxy ${proxy.name}`, state, proxy.lastAccess, "proxy_contact", proxy.refs, proxy.hosts);
  }
  const staleWithoutProxy = staleHosts.filter(row => !row.proxyId || !failedProxies.has(row.proxyId));
  const globalStale = !originUnavailable && staleWithoutProxy.length >= 2 && staleWithoutProxy.length >= Math.ceil(rows.length * 0.75);
  const collectionFailure = !!collector?.error && !isApiFailure && overdue("collection", collector.failedSince || collector.checkedAt);
  const inventoryStopped = !collector?.error && overdue("collection", inventory?.checkedAt ?? start("collection"));
  const collectionDown = globalStale || collectionFailure || inventoryStopped;
  const collectionState = collectionDown ? "unavailable" : !originUnavailable && rows.some(row => evidenceState("collection", row.evidence) === "healthy") ? "healthy" : "unknown";
  add("collection", "collection", "Coleta Zabbix", apiDown && rules.zabbix.enabled ? "unknown" : collectionState, inventory?.checkedAt ?? collectorToken, collectionFailure ? safeReason(collector?.error, "collection_failed") : "metrics_stale", collectionFailure || inventoryStopped ? allRefs : refs(staleHosts), collectionFailure || inventoryStopped ? allNames : staleHosts.map(row => row.name), undefined, collectionFailure ? collector?.lastSuccess ?? 0 : Math.max(0, ...staleHosts.map(host => host.evidence.observedAt)));
  const monitorCollector = rules.worker.enabled && config.settings.workers.includes("collector");
  const commonUnavailable = apiDown && rules.zabbix.enabled || collectionDown && rules.collection.enabled || collectorStopped && monitorCollector;
  const pendingSource = originUnavailable && (isApiFailure ? rules.zabbix.enabled || monitorCollector : rules.collection.enabled || monitorCollector);
  if (!originUnavailable && inventory?.proxies === null && rules.collection.enabled) {
    const ids = [...new Set(rows.flatMap(row => row.proxyId ? [row.proxyId] : []))];
    for (const id of ids) {
      const members = rows.filter(row => row.proxyId === id);
      const stale = members.filter(member => evidenceState("collection", member.evidence) === "unavailable");
      const groupState = !commonUnavailable && members.length >= 2 && stale.length === members.length ? "unavailable" : members.every(member => evidenceState("collection", member.evidence) === "healthy") ? "healthy" : "unknown";
      if (groupState === "unavailable") failedProxies.add(id);
      add("collection", `proxy-coverage:${id}`, `Coleta Zabbix · Proxy ${id}`, groupState, inventory.checkedAt, "proxy_metrics_stale", refs(members), stale.map(member => member.name), undefined, Math.max(0, ...members.map(member => member.evidence.observedAt)));
    }
  }
  const correlated = (resource: IntegrityResource) => commonUnavailable || pendingSource || !!resource.proxyId && failedProxies.has(resource.proxyId);
  const asgardEvidence = inventory?.asgard;
  const hypervisorMissing = !!asgardEvidence && rules.asgard.enabled && !correlated(asgardEvidence) && evidenceState("asgard", asgardEvidence.evidence) === "unavailable";
  const blockedVm = (vm: IntegrityResource) => !(vm.evidence.state === "down" && vm.evidence.validUntil > now) &&
    (correlated(vm) || hypervisorMissing && !vm.agentCoverage && vm.hostKey === asgardEvidence?.hostKey);
  const forResource = (rule: IntegrityRule, resource: IntegrityResource, fallbackName?: string, affectedRefs = resource.refs) => {
    const realTarget = resource.refs.map(ref => targetByRef.get(ref)).find(target => !!target && enabledTarget(target) && (target.kind === "storage" || target.identity.resourceType === "host"));
    const state = (rule === "vm" ? blockedVm(resource) : correlated(resource)) ? "unknown" : evidenceState(rule, resource.evidence);
    add(rule, rule === "asgard" ? "asgard" : resource.key, fallbackName ?? resource.name, state, resource.evidence.observedAt, resource.evidence.state === "down" ? "vm_stopped" : "metrics_stale", affectedRefs, undefined, realTarget?.ref);
  };
  if (inventory?.asgard) forResource("asgard", inventory.asgard, "ASGARD");
  else if (input.asgardHostKey) {
    const asgardRefs = input.targets.filter(target => target.enabled && target.kind === "resource" && target.identity.hostKey === input.asgardHostKey).map(target => target.ref);
    forResource("asgard", { key: input.asgardHostKey, hostKey: input.asgardHostKey, name: "ASGARD", refs: asgardRefs.length ? asgardRefs : [integrityAsgardRef], evidence: { observedAt: 0, validUntil: 0, state: "unknown" } });
  }
  const criticalRef = (ref: string) => { const target = targetByRef.get(ref); return !!target && enabledTarget(target); };
  for (const storage of inventory?.storages ?? []) if (storage.refs.some(criticalRef)) forResource("storage", storage);
  for (const target of input.targets.filter(target => target.kind === "storage" && enabledTarget(target))) {
    if (!inventory?.storages.some(storage => storage.refs.includes(target.ref))) forResource("storage", { key: target.ref, name: target.label, hostKey: String(target.identity.hostId), refs: [target.ref], evidence: { observedAt: 0, validUntil: 0, state: "unknown" } });
  }
  const selected = (inventory?.vms ?? []).filter(vm => config.settings.vmKeys.includes(vm.key) || vm.refs.some(criticalRef));
  for (const key of config.settings.vmKeys) if (!selected.some(vm => vm.key === key)) selected.push({ key, hostKey: input.asgardHostKey ?? "ASGARD", name: config.vmNames[key] ?? key, refs: [], evidence: { observedAt: 0, validUntil: 0, state: "unknown" }, expectedRunning: true });
  // A configured VM with no Agent still has hypervisor evidence; do not claim guest health from that source.
  const affected = selected.filter(vm => !blockedVm(vm) && evidenceState("group", vm.evidence) === "unavailable");
  const onset = (resource: IntegrityResource) => resource.evidence.failedSince ?? resource.evidence.validUntil ?? resource.evidence.observedAt;
  const newestOnset = Math.max(0, ...affected.map(onset));
  const degraded = affected.filter(vm => newestOnset - onset(vm) <= grace("group"));
  const groupDown = degraded.length >= config.settings.groupMinimum;
  const groupRefs = [...new Set([...(inventory?.asgard?.refs ?? []), ...refs(degraded)])];
  add("group", "vms", "ASGARD · VMs afetadas", groupDown ? "unavailable" : !originUnavailable && selected.length && selected.every(vm => ["healthy", "suppressed"].includes(evidenceState("group", vm.evidence))) ? "healthy" : "unknown", inventory?.checkedAt ?? 0, "multiple_vms", groupRefs, degraded.map(vm => vm.name));
  for (const vm of selected) {
    const displayRefs = vm.refs.length ? vm.refs : inventory?.asgard?.refs ?? [integrityAsgardRef];
    if (groupDown && rules.group.enabled && degraded.includes(vm)) {
      // Keep existing incidents open; the aggregate owns the new announcement.
      add("vm", vm.key, vm.name, "unknown", vm.evidence.observedAt, "multiple_vms", displayRefs, undefined, vm.refs.find(ref => criticalRef(ref) && targetByRef.get(ref)?.identity.resourceType === "host"));
    } else forResource("vm", vm, undefined, displayRefs);
  }
  // Retain critical hosts whose VM link is unavailable. Avoid duplicate host/VM incidents.
  const linked = new Set(selected.flatMap(vm => vm.refs));
  for (const host of inventory?.hosts ?? []) if (host.key !== inventory?.asgard?.key && host.refs.some(ref => criticalRef(ref) && !linked.has(ref))) forResource("vm", host);
  for (const target of input.targets.filter(target => target.kind === "resource" && target.identity.resourceType === "host" && enabledTarget(target))) {
    if (target.identity.hostKey === (inventory?.asgard?.hostKey ?? input.asgardHostKey) || linked.has(target.ref) || inventory?.hosts.some(host => host.refs.includes(target.ref))) continue;
    forResource("vm", { key: target.ref, name: target.label, hostKey: String(target.identity.hostKey), refs: [target.ref], evidence: { observedAt: 0, validUntil: 0, state: "unknown" } });
  }

  const latestFailure = webhook.terminalAt > webhook.deliveredAt && webhook.terminalAt >= start("webhook");
  const queueStalled = webhook.backlogAt > 0 && overdue("webhook", webhook.backlogAt);
  const dispatcher = workers.dispatcher;
  const dispatcherFailed = overdue("webhook", dispatcher?.lastSuccess || dispatcher?.failedSince || dispatcher?.checkedAt || start("webhook"));
  const webhookDown = webhook.active && (latestFailure || queueStalled || dispatcherFailed);
  for (const worker of config.settings.workers) {
    if (worker === "dispatcher" && !webhook.active) continue;
    const beat = workers[worker];
    const expired = overdue("worker", beat?.lastSuccess || beat?.failedSince || beat?.checkedAt || start("worker")) && (!beat?.lastSuccess || now - beat.lastSuccess >= grace("worker"));
    const explained = worker === "collector" && (apiDown && rules.zabbix.enabled || collectionDown && rules.collection.enabled) || worker === "dispatcher" && rules.webhook.enabled && webhookDown;
    const state = explained ? "unknown" : expired ? "unavailable" : beat?.lastSuccess && !beat.error && now - beat.checkedAt < grace("worker") ? "healthy" : "unknown";
    add("worker", worker, `Pulse · ${integrityWorkerLabels[worker]}`, state, beat?.checkedAt ?? 0, safeReason(beat?.error, "worker_heartbeat"), worker === "collector" ? allRefs : [], worker === "collector" ? allNames : undefined, undefined, beat?.lastSuccess ?? 0);
  }
  const webhookState = !webhook.active ? "suppressed" : webhookDown ? "unavailable" : dispatcher?.lastSuccess && !dispatcher.error && webhook.deliveredAt >= webhook.terminalAt ? "healthy" : "unknown";
  add("webhook", "delivery", "Pulse · Notificações externas", webhookState, webhookState === "healthy" ? dispatcher?.lastSuccess ?? 0 : webhook.terminalAt || webhook.backlogAt || dispatcher?.checkedAt || 0, dispatcherFailed ? "webhook_queue_unavailable" : safeReason(webhook.outcome, "webhook_delivery"), [], undefined, undefined, webhook.deliveredAt);
  // Permission errors and an incomplete inventory are unknown observations, not recovery or removal.
  for (const target of input.targets.filter(target => target.kind === "integrity" && target.enabled)) {
    const rule = target.identity.rule as IntegrityRule, key = String(target.identity.key);
    if (rules[rule]?.enabled && !findings.some(finding => finding.rule === rule && finding.key === key) &&
      ((rule === "proxy" && (originUnavailable || inventory?.proxies === null)) || (rule === "vm" && config.settings.vmKeys.includes(key) && !inventory))) add(rule, key, target.label, "unknown", 0, "coverage_unavailable", [], undefined, target.ref);
  }
  return findings;
}

async function readInputs(now = Date.now()): Promise<IntegrityInputs> {
  const config = await readIntegrityConfig();
  const { rows } = await getDatabase().query("SELECT key,value FROM pulse_settings WHERE key=ANY($1::text[])", [[integrityInventoryKey, "asgardHostKey", ...integrityWorkers.map(integrityWorkerKey)]]);
  const values = new Map(rows.map(row => [row.key as string, row.value]));
  const workers = Object.fromEntries(integrityWorkers.map(worker => [worker, values.get(integrityWorkerKey(worker))])) as IntegrityInputs["workers"];
  const webhook = (await getDatabase().query(`SELECT w.active,w.generation,
    COALESCE((SELECT extract(epoch FROM max(finished_at))*1000 FROM notification_webhook_delivery d WHERE d.generation=w.generation AND d.outcome NOT IN ('delivered','cancelled') AND d.finished_at IS NOT NULL),0) AS terminal,
    COALESCE((SELECT extract(epoch FROM max(finished_at))*1000 FROM notification_webhook_delivery d WHERE d.generation=w.generation AND d.outcome='delivered'),0) AS delivered,
    COALESCE((SELECT extract(epoch FROM min(e.created_at))*1000 FROM notification_webhook_delivery d JOIN notification_event e ON e.id=d.event_id WHERE d.generation=w.generation AND d.finished_at IS NULL AND d.attempts>0 AND d.outcome IS NOT NULL),0) AS backlog,
    (SELECT outcome FROM notification_webhook_delivery d WHERE d.generation=w.generation AND d.outcome IS NOT NULL AND d.outcome<>'cancelled' ORDER BY COALESCE(finished_at,due_at) DESC LIMIT 1) AS outcome FROM notification_webhook w WHERE id=1`)).rows[0];
  return { config, inventory: values.get(integrityInventoryKey) ?? null, workers, webhook: { active: !!webhook?.active, terminalAt: Number(webhook?.terminal ?? 0), deliveredAt: Number(webhook?.delivered ?? 0), backlogAt: Number(webhook?.backlog ?? 0), outcome: webhook?.outcome ?? null, generation: webhook?.generation }, targets: await notificationTargets(), now, asgardHostKey: values.get("asgardHostKey") };
}

export async function monitoringIntegrityReport() {
  const input = await readInputs();
  const findings = evaluateIntegrity(input);
  const checks = findings.map(finding => ({ rule: finding.rule, resource: finding.name.slice(0, 120), status: finding.state, reason: finding.reason, lastEvidenceAt: finding.lastEvidence ? new Date(finding.lastEvidence).toISOString() : null }));
  return { status: checks.some(check => check.status === "unavailable") ? "unavailable" : "ok", checks, observedAt: new Date(input.now).toISOString(), proxyCoverage: input.inventory?.proxies === null ? "unavailable" : input.inventory?.proxies ? "available" : "awaiting" };
}

let lastRun = 0;
export async function superviseMonitoringHealth() {
  if (Date.now() - lastRun < 15000) return;
  lastRun = Date.now();
  try {
    const config = await readIntegrityConfig();
    if (!Object.values(config.settings.rules).some(rule => rule.enabled)) return;
    const lease = await getDatabase().connect();
    let locked = false;
    try {
      locked = (await lease.query("SELECT pg_try_advisory_lock(734021033::bigint) AS locked")).rows[0].locked;
      if (!locked) return;
      const last = (await lease.query("SELECT value FROM pulse_settings WHERE key='monitoringHealthLastCheck'")).rows[0]?.value;
      if (typeof last === "number" && Date.now() - last < 15000) return;
      const input = await readInputs();
      const findings = evaluateIntegrity(input);
      const definitions: SyntheticTarget[] = findings.filter(finding => !finding.targetRef || finding.targetRef.startsWith("integrity:")).map(finding => ({ id: integrityTargetId(`${finding.rule}:${finding.key}`), label: finding.name.slice(0, 120), enabled: true, identity: { rule: finding.rule, key: finding.key } }));
      if (!await notificationTransaction(async client => {
        await client.query("SELECT key FROM pulse_settings WHERE key=$1 FOR SHARE", [integritySettingKey]);
        return registerIntegrityTargets(client, input.config, definitions);
      })) return;
      const targets = new Map((await notificationTargets()).map(target => [target.ref, target]));
      const prior = new Map((await lease.query("SELECT target_ref,condition_key,checkpoint,incident_id FROM notification_target_state WHERE condition_key LIKE 'integrity:%'")).rows.map(row => [`${row.target_ref}/${row.condition_key}`, row]));
      const grouped = new Map<string, NotificationObservation[]>();
      for (const finding of findings) {
        const ref = finding.targetRef ?? `integrity:${integrityTargetId(`${finding.rule}:${finding.key}`)}`;
        const target = targets.get(ref);
        if (!target) continue;
        const key = `integrity:${finding.rule}`, previous = prior.get(`${ref}/${key}`);
        if (finding.state === "unknown" && !previous?.checkpoint?.candidate) continue;
        if (finding.state === "healthy" && previous?.checkpoint?.confirmed === "healthy" && !previous.incident_id) continue;
        if (previous?.checkpoint?.confirmed === finding.state && previous?.checkpoint?.fingerprint === finding.fingerprint) continue;
        const checkedAt = Date.now();
        const observation: NotificationObservation = { key, family: "integrity", source: "integrity", eventType: "unavailable", messageCode: integrityMessageCodes[finding.rule], integrityRevision: input.config.revision, integrityWebhookGeneration: finding.rule === "webhook" ? input.webhook.generation : undefined,
          observation: { epoch: target.epoch, fingerprint: finding.fingerprint, checkedAt, observedAt: finding.state === "unavailable" ? checkedAt : Math.min(finding.observedAt, checkedAt), validUntil: checkedAt + 120000, state: finding.state, severity: "critical", sourceSeverity: null, confirmation: finding.state === "healthy" ? "sampled" : "explicit" },
          diagnostic: { integrityReason: finding.reason, lastEvidenceAt: finding.lastEvidence ? new Date(finding.lastEvidence).toISOString() : undefined, missingSeconds: finding.lastEvidence ? Math.max(0, Math.floor((checkedAt - finding.lastEvidence) / 1000)) : undefined, affectedRefs: finding.refs.slice(0, 500), affectedCount: finding.affectedNames?.length, affectedNames: finding.affectedNames?.slice(0, 40) } };
        const list = grouped.get(ref) ?? [];
        if (!list.some(item => item.key === key)) list.push(observation);
        grouped.set(ref, list);
        prior.delete(`${ref}/${key}`);
      }
      // A removed/disabled target has no current finding. Cancel only its own integrity condition.
      for (const row of prior.values()) {
        const target = targets.get(row.target_ref);
        if (!target || target.enabled) continue;
        const rule = row.condition_key.slice(10) as IntegrityRule;
        if (!(rule in integrityRules)) continue;
        const checkedAt = Date.now();
        const list = grouped.get(target.ref) ?? [];
        list.push({ key: row.condition_key, family: "integrity", source: "integrity", eventType: "unavailable", messageCode: integrityMessageCodes[rule], integrityRevision: input.config.revision, observation: { epoch: target.epoch, fingerprint: "suppressed", checkedAt, observedAt: checkedAt, validUntil: checkedAt + 120000, state: "suppressed", severity: "critical", sourceSeverity: null, confirmation: "explicit" } });
        grouped.set(target.ref, list);
      }
      const budget = AbortSignal.timeout(8000);
      const pending = [...grouped.entries()];
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
        while (cursor < pending.length && !budget.aborted) {
          const [ref, observations] = pending[cursor++];
          await safelyRecordNotifications(targets.get(ref)!, observations, [], budget);
        }
      }));
      await lease.query("INSERT INTO pulse_settings(key,value) VALUES('monitoringHealthLastCheck',to_jsonb($1::bigint)) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=clock_timestamp()", [Date.now()]);
    } finally {
      if (locked) await lease.query("SELECT pg_advisory_unlock(734021033::bigint)").catch(() => undefined);
      lease.release();
    }
  } catch { console.error(JSON.stringify({ event: "monitoring_health_supervision_failed" })); }
}
