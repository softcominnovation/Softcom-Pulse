import { recordAgentUsage } from "../notifications/agent-usage.ts";
import { recordStorageUsage } from "../notifications/storage-usage.ts";
import { recordAsgardStorageUsage } from "../notifications/asgard-storage-usage.ts";
import { readAsgardStorageConfig } from "../config/asgard-storage.ts";
import { defaultAsgardStorage, type AsgardStorageConfig } from "../../config/asgard-storage.ts";
import { asgardPoolName, asgardStorageCapacity } from "../../monitoring/asgard-storage.ts";
import { collectAsgardAgentStorage } from "./asgard-agent-storage.ts";
import "server-only";
import { captureNotificationTargets } from "../notifications/http.ts";
import { recordZabbixNotifications } from "../notifications/zabbix.ts";
import { recordSignalServiceNotifications } from "../notifications/signal-service.ts";
import { z } from "zod";
import { listResources } from "../config/repository.ts";
import { readScopeSettings, selectScope, assertHypervisor, ensureBootstrapMonitoringScope } from "./scope.ts";
import { zabbixCall } from "./client.ts";
import { zabbixHostSchema, zabbixProblemSchema, type Rpc } from "./types.ts";
import { readItemMetadata, readItemValues } from "./item-inventory.ts";
import { needsValue } from "./mapping.ts";
import { normalizeInventory, normalizeProblems, summarize, type Trigger } from "./normalize.ts";
import { sourceBindingsSchema } from "./bindings.ts";
import { cardResource, configuredResource } from "../monitoring/read.ts";
import { overviewSnapshotSchema } from "../../monitoring/contracts.ts";
import { snapshotKeys } from "../cache/snapshots.ts";
import { discoverAgentCandidates, type AgentDiscovery } from "./discovery.ts";
import { BffError } from "../bff.ts";
import { collectStorage, needsStorageValue, isStorageHost } from "./storage.ts";
import { readSnapshotBatch, snapshotData } from "../cache/snapshots.ts";
import { storageSnapshotSchema, type StorageSnapshot } from "../../storage/contracts.ts";
import { getPrisma } from "../prisma.ts";
import { captureIntegrityInventory } from "../monitoring-health/inventory.ts";

const hostOutput = ["hostid", "host", "name", "status", "monitored_by", "proxyid", "proxy_groupid", "assigned_proxyid", "maintenance_status"];
const triggerSchema = z.object({
  triggerid: z.string(),
  status: z.string(),
  hosts: z.array(z.object({ host: z.string() })),
  items: z.array(z.object({ itemid: z.string(), key_: z.string().optional(), status: z.string().optional() })),
});

/** Keep only problems whose trigger exists and is enabled (status "0"). Disabled/missing triggers are not operational. */
export function selectActiveProblems<T extends { objectid: string }>(
  problems: T[],
  triggers: { triggerid: string; status: string }[],
): T[] {
  const statusById = new Map(triggers.map(trigger => [trigger.triggerid, trigger.status]));
  return problems.filter(problem => statusById.get(problem.objectid) === "0");
}

export async function collectSnapshots(options: {
  rpc?: Rpc;
  scope?: Awaited<ReturnType<typeof readScopeSettings>>;
  configs?: Awaited<ReturnType<typeof listResources>>;
  signal?: AbortSignal;
  now?: number;
  /** When false, skips the light discovery host.get (Collector throttles via PULSE_DISCOVERY_EVERY_N_CYCLES). Default true. */
  discover?: boolean;
  storageHostIds?: string[];
  previousStorage?: StorageSnapshot | null;
  asgardStorage?: AsgardStorageConfig;
} = {}) {
  const startedAt = Date.now();
  const notificationTargets = options.scope ? new Map() : await captureNotificationTargets();
  const rpc = options.rpc ?? zabbixCall, signal = options.signal;
  const runDiscovery = options.discover !== false;
  let settings = options.scope ?? await readScopeSettings();
  if (!options.scope && (!settings.scope || !settings.asgardHostKey)) {
    const bootstrapped = await ensureBootstrapMonitoringScope();
    settings = { scope: bootstrapped.scope, asgardHostKey: bootstrapped.asgardHostKey };
  }
  const configs = options.configs ?? await listResources();
  const rawHosts = z.array(zabbixHostSchema).parse(await rpc("host.get", {
    output: hostOutput, ...(settings.scope ? { filter: { host: settings.scope.hostKeys } } : {}),
    selectTags: ["tag", "value"], selectHostGroups: ["name"], selectInterfaces: ["type", "main", "available"], limit: 501,
  }, signal));
  if (rawHosts.length > 500) throw new BffError(503, "monitoring_scope_too_large");
  const scope = selectScope(rawHosts, settings), hostids = scope.hosts.map(h => h.hostid);
  const metadata = await readItemMetadata(rpc, hostids, signal);
  assertHypervisor(metadata, scope.hosts.find(h => h.host === scope.asgardHostKey)!.hostid);
  const storageHostIds = new Set(rawHosts.filter(isStorageHost).map(host => host.hostid));
  const selected = metadata.filter(item => needsValue(item) || storageHostIds.has(item.hostid) && needsStorageValue(item));
  const values = await readItemValues(rpc, selected.map(item => item.itemid), signal);
  const byId = new Map(values.map(i => [i.itemid, i]));
  const items = metadata.map(item => ({ ...item, ...byId.get(item.itemid) }));
  const inventory = normalizeInventory(scope.hosts, items, scope.asgardHostKey, scope.vmLinks, options.now);
  const asgard = inventory.hosts.find(h => h.hostKey === scope.asgardHostKey)!;
  const enabledHostKeys = new Set(scope.hosts.filter(host => host.status === "0").map(host => host.host));
  const enabledHosts = inventory.hosts.filter(host => enabledHostKeys.has(host.hostKey));
  const asgardConfig = options.asgardStorage ?? (options.scope ? defaultAsgardStorage() : await readAsgardStorageConfig(scope.asgardHostKey).catch(() => {
    console.error(JSON.stringify({ event: "asgard_storage_configuration_unavailable" }));
    return defaultAsgardStorage();
  }));
  const supplementalSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(Math.max(1, Math.min(4000, 19000 - (Date.now() - startedAt))))]);
  const supplemental = asgard.storages.some(storage => storage.name === asgardPoolName) ? collectAsgardAgentStorage(rpc, asgard, enabledHosts, scope.vmLinks, options.now ?? Date.now(), supplementalSignal).catch(() => {
    console.error(JSON.stringify({ event: "asgard_storage_agent_inventory_unavailable" }));
    return undefined;
  }) : Promise.resolve(undefined);
  const rawProblems = z.array(zabbixProblemSchema).parse(await rpc("problem.get", { hostids, source: 0, object: 0, recent: false, output: ["eventid", "objectid", "name", "severity", "clock", "suppressed"], selectTags: ["tag", "value"], limit: 5001 }, signal));
  if (rawProblems.length > 5000) throw new BffError(503, "zabbix_problems_too_large");
  const triggerids = [...new Set(rawProblems.map(problem => problem.objectid))];
  const triggerRows = rawProblems.length
    ? z.array(triggerSchema).parse(await rpc("trigger.get", { triggerids, output: ["triggerid", "status"], selectHosts: ["host"], selectItems: ["itemid", "key_", "status"] }, signal))
    : [];
  const activeProblems = selectActiveProblems(rawProblems, triggerRows);
  const triggers: Trigger[] = triggerRows
    .filter(trigger => trigger.status === "0")
    .map(({ triggerid, hosts, items }) => ({ triggerid, hosts, items }));
  const problems = normalizeProblems(activeProblems, triggers, inventory);
  asgard.asgardAgentStorageSources = await supplemental;
  const asgardCapacity = asgardStorageCapacity(asgard, enabledHosts, asgardConfig.settings, options.now, asgardConfig.trackedVolumes);
  asgard.asgardEffectiveStorage = asgardCapacity.effective;
  asgard.asgardProvisionedStorage = asgardCapacity.provisioned;
  const resources = configs.filter(c => c.enabled && c.dashboardEnabled).map(config => configuredResource(config, inventory));
  const highlighted = resources.map(resource => cardResource(resource, inventory.hosts));
  const critical = resources.filter(r => r.config.critical);
  const criticalAffected = critical.some(r => !r.resource || ("availability" in r.resource ? r.resource.availability === "unknown" : r.resource.status === "unknown")) ? null : critical.filter(r => r.resource && ("availability" in r.resource ? r.resource.availability === "unreachable" : r.resource.status !== "running" || r.resource.health === "unhealthy")).length;
  const summary = { ...summarize(inventory, problems, criticalAffected), problems: activeProblems.length };
  const entries: Record<string, unknown> = {
    [snapshotKeys.hosts]: inventory.hosts, [snapshotKeys.problems]: problems,
    [snapshotKeys.overview]: overviewSnapshotSchema.parse({ summary, asgardSummary: { host: asgard, vms: asgard.vms } }),
    [snapshotKeys.bindings]: sourceBindingsSchema.parse(inventory.bindings),
  };
  for (const host of inventory.hosts) { entries[snapshotKeys.host(host.hostKey)] = host; entries[snapshotKeys.containers(host.hostKey)] = inventory.containers.filter(c => c.hostKey === host.hostKey); }
  entries[snapshotKeys.dockerCoverage] = {
    hosts: inventory.hosts.filter(host => host.role === "linux").map(host => ({
      hostKey: host.hostKey, complete: false, names: [], observedAt: null, validUntil: null, reason: "coverage_unavailable",
      disabled: scope.hosts.find(item => item.host === host.hostKey)?.status === "1",
    })),
  };
  for (const service of highlighted) entries[snapshotKeys.service(service.id)] = { ...service, status: service.resolution };
  const previousStorage = options.previousStorage !== undefined ? options.previousStorage : options.scope ? null : await readSnapshotBatch([snapshotKeys.storages]).then(batch => snapshotData(batch, snapshotKeys.storages, storageSnapshotSchema.nullable(), null)).catch(() => null);
  const knownStorageHostIds = options.storageHostIds ?? (options.scope ? [] : await getPrisma().storageConfig.findMany({ select: { zabbixHostId: true }, take: 100 }).then(rows => rows.map(row => row.zabbixHostId)).catch(() => []));
  // Storage gets a bounded share of the existing 25s cycle. Its own timeout must
  // leave time to publish successful primary data instead of expiring that cycle.
  const storageSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(Math.max(1, Math.min(8000, 23000 - (Date.now() - startedAt))))]);
  entries[snapshotKeys.storages] = await collectStorage({ rpc, hosts: scope.hosts, items, knownHostIds: knownStorageHostIds, previous: previousStorage, now: options.now ?? Date.now(), signal: storageSignal });
  let discovery: AgentDiscovery | null = null;
  if (runDiscovery && settings.scope) {
    try {
      discovery = await discoverAgentCandidates({
        rpc, scope: settings.scope, asgardHostKey: scope.asgardHostKey, inventoryHosts: inventory.hosts, signal,
      });
    } catch (error) {
      const code = error instanceof BffError ? error.code : "discovery_failed";
      console.error(JSON.stringify({ event: "agent_discovery_failed", error: code }));
    }
  }
  const notifyPrimary = async () => {
    if (!notificationTargets.size || signal?.aborted) return;
    const checkedAt = options.now ?? Date.now();
    await recordZabbixNotifications({ targets: [...notificationTargets.values()], configs, inventory, hosts: scope.hosts,
      problems: rawProblems, triggers: triggerRows, storage: storageSnapshotSchema.parse(entries[snapshotKeys.storages]), checkedAt, rpc, signal });
    await recordAgentUsage({ targets: [...notificationTargets.values()], configs, hosts: inventory.hosts, disabledHosts: scope.hosts.filter(h => h.status === "1").map(h => h.host), checkedAt, scopeRevision: settings.scope?.revision ?? 0, signal });
    await recordStorageUsage([...notificationTargets.values()], storageSnapshotSchema.parse(entries[snapshotKeys.storages]), checkedAt, signal);
    if (enabledHostKeys.has(asgard.hostKey)) await recordAsgardStorageUsage(asgard, asgardConfig, [...notificationTargets.values()], checkedAt, settings.scope?.revision ?? 0, signal);
    const services = await getPrisma().signalService.findMany({ include: { target: { include: { links: true } } } });
    const fresh = (until: string | null | undefined) => !!until && Date.parse(until) > checkedAt;
    await recordSignalServiceNotifications({
      targets: [...notificationTargets.values()],
      services: services.map(service => ({ id: service.id, targetId: service.targetId, servicePrefix: service.servicePrefix, enabled: service.enabled })),
      links: services.flatMap(service => service.target.links.map(link => ({ targetId: service.targetId, hostKey: link.hostKey, vmKey: link.vmKey, parentHostKey: link.parentHostKey }))),
      hosts: inventory.hosts.map(host => ({
        hostKey: host.hostKey, role: host.role, disabled: scope.hosts.find(item => item.host === host.hostKey)?.status === "1", readable: true,
      })),
      vms: inventory.hosts.flatMap(host => host.vms.map(vm => ({
        parentHostKey: vm.parentHostKey, vmKey: vm.vmKey, linuxHostKey: vm.linuxHostKey, state: vm.state, stateFresh: fresh(vm.evidence.validUntil),
      }))),
      containers: inventory.containers.map(container => ({
        hostKey: container.hostKey, name: container.name, status: container.status, statusFresh: fresh(container.evidence.validUntil),
        health: container.health, healthFresh: fresh(container.healthValidUntil),
        cpu: container.metrics.cpuUsagePercent?.value ?? null, memory: container.metrics.memoryUsagePercent?.value ?? null, uptimeSeconds: container.metrics.uptimeSeconds?.value ?? null,
      })),
      coverage: inventory.hosts.filter(host => host.role === "linux").map(host => ({ hostKey: host.hostKey, complete: false, fresh: false, names: [] as string[] })),
      checkedAt, signal,
    });
  };
  const notify = async () => {
    try { await notifyPrimary(); }
    finally {
      if (!options.scope) await captureIntegrityInventory({ hosts: inventory.hosts, rawHosts: scope.hosts, storage: storageSnapshotSchema.parse(entries[snapshotKeys.storages]), targets: [...notificationTargets.values()], asgardHostKey: scope.asgardHostKey, rpc, checkedAt: options.now ?? Date.now(), signal });
    }
  };
  return { entries, discovery, notify, counts: { hosts: inventory.hosts.length, vms: summary.vms, containers: inventory.containers.length, problems: activeProblems.length } };
}
