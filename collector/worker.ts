import "server-only";
import { maintainNotifications } from "../lib/server/notifications/maintenance.ts";
import { setTimeout as delay } from "node:timers/promises";
import { collectSnapshots } from "../lib/server/zabbix/collect.ts";
import { publishSnapshots, markSyncFailure, snapshotTiming } from "../lib/server/cache/snapshots.ts";
import { publishAgentDiscovery } from "../lib/server/cache/discovery.ts";
import { discoveryEveryNCycles } from "../lib/server/zabbix/discovery.ts";
import { getDatabase } from "../lib/server/database.ts";
import { getCache } from "../lib/server/cache.ts";
import { getPrisma } from "../lib/server/prisma.ts";
import { zabbixCall } from "../lib/server/zabbix/client.ts";
import { BffError } from "../lib/server/bff.ts";
import { recordIntegrityHeartbeat } from "../lib/server/monitoring-health/store.ts";
import { superviseMonitoringHealth } from "../lib/server/monitoring-health/supervisor.ts";

export function createCycle(dependencies = { collect: collectSnapshots, publish: publishSnapshots, publishDiscovery: publishAgentDiscovery, fail: markSyncFailure }, report?: (success: boolean, code?: string) => Promise<void>) {
  let active: Promise<boolean> | null = null;
  let cycleIndex = 0;
  const everyN = discoveryEveryNCycles();
  return (signal?: AbortSignal): Promise<boolean> => {
    if (active) return active;
    const lastAttemptAt = new Date().toISOString();
    active = (async () => {
      try {
        const discover = cycleIndex % everyN === 0;
        cycleIndex += 1;
        const { entries, discovery, notify } = await dependencies.collect({ signal, discover });
        if (signal?.aborted) return false;
        await dependencies.publish(entries, new Date().toISOString(), lastAttemptAt);
        if (discovery && dependencies.publishDiscovery) await dependencies.publishDiscovery(discovery).catch(error => {
          const code = error instanceof BffError ? error.code : "discovery_publish_failed";
          console.error(JSON.stringify({ event: "agent_discovery_publish_failed", error: code }));
        });
        if (notify) await notify().catch(() => console.error(JSON.stringify({ event: "notification_collection_failed" })));
        await report?.(true);
        return true;
      } catch (error) {
        const code = error instanceof BffError ? error.code : "collection_failed";
        await dependencies.fail(code, lastAttemptAt).catch(() => {});
        await report?.(false, code);
        return false;
      } finally { active = null; }
    })();
    return active;
  };
}
export async function runCollector(once = false) {
  const { interval } = snapshotTiming(), shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  const pool = getDatabase();
  const lease = await pool.connect();
  lease.on("error", stop);
  let locked = false;
  try {
    locked = (await lease.query("SELECT pg_try_advisory_lock(734021004::bigint) AS locked")).rows[0].locked;
    if (!locked) throw new BffError(503, "collector_already_running");
    const version = await zabbixCall<string>("apiinfo.version", {}, shutdown.signal);
    if (!/^7\.0\.\d+$/.test(version)) throw new BffError(503, "zabbix_version_unsupported");
    console.log(JSON.stringify({ event: "collector_started", zabbixVersion: version }));
    const cycle = createCycle(undefined, once ? undefined : (success, code) => recordIntegrityHeartbeat("collector", success, code ?? null));
    do {
      const started = Date.now();
      await lease.query("SELECT 1");
      const success = await cycle(AbortSignal.any([shutdown.signal, AbortSignal.timeout(25000)]));
      if (!once && !shutdown.signal.aborted) await superviseMonitoringHealth();
      if (success && !shutdown.signal.aborted) await maintainNotifications();
      console.log(JSON.stringify({ event: "collector_cycle", success, durationMs: Date.now() - started }));
      if (once) { if (!success) process.exitCode = 1; break; }
      if (!shutdown.signal.aborted) await delay(Math.max(0, interval - (Date.now() - started)), undefined, { signal: shutdown.signal }).catch(() => {});
    } while (!shutdown.signal.aborted);
  } catch (error) {
    const code = error instanceof BffError ? error.code : "collector_failed";
    if (code !== "collector_already_running") await markSyncFailure(code).catch(() => {});
    if (!once && code !== "collector_already_running") await recordIntegrityHeartbeat("collector", false, code);
    console.error(JSON.stringify({ event: "collector_stopped", error: code }));
    process.exitCode = 1;
  } finally {
    process.removeListener("SIGTERM", stop); process.removeListener("SIGINT", stop);
    if (locked) await lease.query("SELECT pg_advisory_unlock(734021004::bigint)").catch(() => {});
    lease.release();
    const cache = await getCache().catch(() => null);
    if (cache?.isOpen) cache.destroy();
    await getPrisma().$disconnect();
    await pool.end();
  }
}
