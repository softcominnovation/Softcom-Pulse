import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { defaultIntegrityConfig, integrityConfigSchema, integrityInventoryKey, integrityRuleKeys, integritySettingKey, integrityTargetsKey, integrityWorkerKey, integrityWriteSchema, type IntegrityConfig, type IntegrityRule, type IntegrityWorker } from "../../notifications/integrity.ts";
import { getDatabase } from "../database.ts";
import { notificationTransaction, readPolicy, appendChange } from "../notifications/database.ts";
import { BffError } from "../bff.ts";
import { readSnapshotBatch, snapshotKeys, snapshotData, snapshotTiming } from "../cache/snapshots.ts";
import { hostSchema } from "../../monitoring/contracts.ts";
import { operationalVm } from "../../monitoring/asgard-storage.ts";

export type Evidence = { observedAt: number; validUntil: number; state: "current" | "missing" | "down" | "suppressed" | "unknown"; failedSince?: number };
export type IntegrityResource = { key: string; name: string; hostKey: string; refs: string[]; evidence: Evidence; proxyId?: string; expectedRunning?: boolean; agentCoverage?: boolean };
export type IntegrityInventory = { checkedAt: number; asgard: IntegrityResource | null; hosts: IntegrityResource[]; vms: IntegrityResource[]; storages: IntegrityResource[]; proxies: { id: string; name: string; lastAccess: number; refs: string[]; hosts: string[] }[] | null };
export type WorkerHeartbeat = { checkedAt: number; lastSuccess: number; failedSince: number; error: string | null };
export type SyntheticTarget = { id: string; label: string; enabled: boolean; identity: { rule: IntegrityRule; key: string } };

export function integrityTargetId(key: string) {
  const hex = createHash("sha256").update("pulse-monitoring-health:" + key).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function readIntegrityConfig(client?: PoolClient): Promise<IntegrityConfig> {
  const { rows } = await (client ?? getDatabase()).query("SELECT value FROM pulse_settings WHERE key=$1", [integritySettingKey]);
  return rows.length ? integrityConfigSchema.parse(rows[0].value) : defaultIntegrityConfig();
}

export async function readIntegritySettings() {
  const data = await readIntegrityConfig();
  const hosts = await readSnapshotBatch([snapshotKeys.hosts]).then(batch =>
    batch.sync?.status === "ok" && batch.sync.lastSuccessfulAt && Date.now() - Date.parse(batch.sync.lastSuccessfulAt) <= snapshotTiming().staleAfter
      ? snapshotData(batch, snapshotKeys.hosts, z.array(hostSchema), []) : []).catch(() => []);
  const vms = hosts.filter(host => host.role === "hypervisor").flatMap(host => host.vms.filter(operationalVm).map(vm => ({ key: vm.vmKey, name: vm.displayName ?? vm.name, id: vm.vmId, state: vm.state, agent: !!vm.linuxHostKey })));
  const inventory = (await getDatabase().query("SELECT value FROM pulse_settings WHERE key=$1", [integrityInventoryKey])).rows[0]?.value as IntegrityInventory | undefined;
  return { data, vms, proxyCoverage: inventory?.proxies === null ? "unavailable" : inventory?.proxies ? "available" : "awaiting" };
}

export async function saveIntegritySettings(input: unknown) {
  const { expectedRevision, settings } = integrityWriteSchema.parse(input);
  const preview = await readIntegritySettings();
  if (settings.vmKeys.some(key => !preview.data.settings.vmKeys.includes(key) && !preview.vms.some(vm => vm.key === key))) throw new BffError(409, "monitoring_health_vm_unavailable");
  await notificationTransaction(async client => {
    await readPolicy(client, true);
    await client.query("SELECT pg_advisory_xact_lock(734021031::bigint)");
    const current = await readIntegrityConfig(client);
    if (current.revision !== expectedRevision) throw new BffError(409, "revision_conflict");
    if (JSON.stringify(current.settings) === JSON.stringify(settings)) return;
    const changed = integrityRuleKeys.filter(key => JSON.stringify(settings.rules[key]) !== JSON.stringify(current.settings.rules[key]) ||
      (["vm", "group"].includes(key) && JSON.stringify(settings.vmKeys) !== JSON.stringify(current.settings.vmKeys)) ||
      (key === "group" && settings.groupMinimum !== current.settings.groupMinimum) || (key === "worker" && JSON.stringify(settings.workers) !== JSON.stringify(current.settings.workers)));
    const since = { ...current.since };
    for (const rule of changed) since[rule] = Date.now();
    const vmNames = Object.fromEntries(settings.vmKeys.map(key => [key, (preview.vms.find(vm => vm.key === key)?.name ?? current.vmNames[key] ?? key).slice(0, 120)]));
    await putSetting(client, integritySettingKey, { revision: current.revision + 1, settings, since, vmNames });
    const keys = changed.map(rule => `integrity:${rule}`);
    if (keys.length) {
      // Every integrity condition is independent from availability/usage incidents on the same resource.
      await client.query("DELETE FROM notification_target_state WHERE condition_key=ANY($1::text[])", [keys]);
      const cancelled = await client.query("UPDATE notification_incident SET status='cancelled',closed_at=clock_timestamp(),changed_at=clock_timestamp(),message_code='monitor_changed' WHERE status='active' AND condition_key=ANY($1::text[]) RETURNING id", [keys]);
      const revision = await appendChange(client, "policy_changed", {}, true);
      if (cancelled.rowCount) await client.query("UPDATE notification_incident SET revision=$1 WHERE id=ANY($2::uuid[])", [revision, cancelled.rows.map(row => row.id)]);
    }
    const previous = (await client.query("SELECT value FROM pulse_settings WHERE key=$1 FOR UPDATE", [integrityTargetsKey])).rows[0]?.value as SyntheticTarget[] | undefined;
    if (previous) await putSetting(client, integrityTargetsKey, previous.map(target => changed.includes(target.identity.rule) ? { ...target, enabled: false } : target));
  });
  return readIntegritySettings();
}

export async function putSetting(client: PoolClient | ReturnType<typeof getDatabase>, key: string, value: unknown) {
  await client.query("INSERT INTO pulse_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=clock_timestamp()", [key, JSON.stringify(value)]);
}

export async function recordIntegrityHeartbeat(worker: IntegrityWorker, success: boolean, error: string | null = null, now = Date.now()) {
  const safeError = error && /^[a-z_]{1,80}$/.test(error) ? error : success ? null : "worker_failed";
  try {
    await getDatabase().query(`INSERT INTO pulse_settings(key,value) VALUES($1,jsonb_build_object('checkedAt',$2::bigint,'lastSuccess',CASE WHEN $3::boolean THEN $2::bigint ELSE 0 END,'failedSince',CASE WHEN $3::boolean THEN 0 ELSE $2::bigint END,'error',$4::text))
      ON CONFLICT(key) DO UPDATE SET value=jsonb_build_object('checkedAt',$2::bigint,'lastSuccess',CASE WHEN $3::boolean THEN $2::bigint ELSE COALESCE((pulse_settings.value->>'lastSuccess')::bigint,0) END,'failedSince',CASE WHEN $3::boolean THEN 0 ELSE COALESCE(NULLIF((pulse_settings.value->>'failedSince')::bigint,0),$2::bigint) END,'error',$4::text),updated_at=clock_timestamp()
      WHERE COALESCE((pulse_settings.value->>'checkedAt')::bigint,0)<=$2::bigint`, [integrityWorkerKey(worker), now, success, safeError]);
  } catch { console.error(JSON.stringify({ event: "monitoring_health_heartbeat_failed", worker })); }
}

export async function registerIntegrityTargets(client: PoolClient, config: IntegrityConfig, definitions: SyntheticTarget[]) {
  const current = await readIntegrityConfig(client);
  if (current.revision !== config.revision) return false;
  const previous = (await client.query("SELECT value FROM pulse_settings WHERE key=$1 FOR UPDATE", [integrityTargetsKey])).rows[0]?.value as SyntheticTarget[] | undefined;
  const map = new Map(definitions.map(target => [target.id, target]));
  for (const old of previous ?? []) if (!map.has(old.id) && map.size < 800) map.set(old.id, { ...old, enabled: false });
  const targets = [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (JSON.stringify(previous) !== JSON.stringify(targets)) await putSetting(client, integrityTargetsKey, targets);
  if (definitions.length) await client.query("INSERT INTO notification_target_state(target_ref,condition_key) SELECT unnest($1::text[]),'$lifecycle' ON CONFLICT DO NOTHING", [definitions.map(t => `integrity:${t.id}`)]);
  return true;
}
