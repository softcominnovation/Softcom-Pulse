import { memoryHistorySource } from "../zabbix/memory-history.ts";
import { projectVmMemory, projectHostMemory, resolveMemory } from "../../monitoring/vm-memory.ts";
import { withAgentCards } from "./agent-presentation.ts";
import "server-only";
import { withProblemOrigins } from "../../monitoring/problems.ts";
import { applyProblemVisibility } from "./problem-visibility.ts";
import { readScopeSettings } from "../zabbix/scope.ts";
import { z } from "zod";
import { blockCatalog, effectiveOptions } from "../../config/presentation.ts";
import type { ResourceConfig } from "../../config/resources.ts";
import { buildCustomAvailabilityCards, buildDefaultAvailabilityCards, collectCustomAvailabilityRefs } from "../../dashboard/availability-cards.ts";
import { resolveResource } from "../../monitoring/selectors.ts";
import {
  hostSchema, problemSchema, overviewSnapshotSchema, emptySummary,
  type AvailabilityPanelData, type Host, type Container, type ConfiguredResource, type Metrics, type Overview, type OverviewBlock, type History,
} from "../../monitoring/contracts.ts";
import { BffError } from "../bff.ts";
import { getPresentation, getResource, listResources } from "../config/repository.ts";
import { readSnapshotBatch, readResult, snapshotData, snapshotKeys } from "../cache/snapshots.ts";

import { freshness, readInventory } from "./inventory.ts";
import { sourceBindingsSchema } from "../zabbix/bindings.ts";
import { queryHistory } from "../zabbix/history.ts";
import { isVmTemplate, operationalHost, operationalProblems } from "./virtual-machines.ts";
import { readDisplayNames } from "./display-names.ts";
import { visibleMetric } from "../../services/presentation.ts";
import { hostMetricsPreference, resolveAvailabilityCardMetrics } from "../../monitoring/card-metrics.ts";
import { listProbeCardsByIds, readProbeOverview } from "../probe/overview.ts";
import { listHighlightedStandaloneVps, listStandaloneVpsByIds } from "../vps/repository.ts";
import { listHighlightedSignalTargets, listSignalFlowTarget, listSignalServiceCards, listSignalTargetsByIds } from "../signal/repository.ts";
import { readStorages } from "./storages.ts";
import { overviewBlocks } from "./overview-blocks.ts";

export function linkedMachineName(hostKey: string, hosts: Host[]) {
  const vm = hosts.flatMap(host => host.vms).find(item => item.linuxHostKey === hostKey);
  if (vm) return vm.displayName ?? vm.name;
  const host = hosts.find(item => item.hostKey === hostKey);
  return host?.displayName ?? host?.name ?? hostKey;
}
export function configuredResource(config: ResourceConfig, inventory: { hosts: Host[]; containers: Container[] }): ConfiguredResource {
  const resolution = resolveResource(config, inventory);
  const target = resolution.target;
  const host = target && !("reference" in target) && target.role === "linux" ? target : null;
  const links = host ? inventory.hosts.flatMap(h => h.vms).filter(vm => vm.linuxHostKey === host.hostKey) : [];
  const metrics = host ? { ...host.metrics, ...resolveMemory(host.metrics, links.length === 1 ? links[0].metrics : undefined, hostMetricsPreference(config.presentation)) } : target?.metrics ?? {};
  return { id: config.id, config, resolved: resolution.resolved, resolution: resolution.resolution, resource: target, metrics };
}
export function cardResource(resource: ConfiguredResource, hosts: Host[] = []): ConfiguredResource {
  const p = resource.config.presentation;
  const visibleMetrics = (metrics: Metrics): Metrics => Object.fromEntries(Object.entries(metrics).filter(([key]) => {
    if (key.startsWith("cpu")) return p.showCpu || p.cardMetrics?.includes("cpu");
    if (key.startsWith("memory")) return p.showMemory || p.cardMetrics?.includes("memory");
    if (key.startsWith("disk")) return p.showDisk || p.cardMetrics?.includes("disk");
    if (key.startsWith("network")) return p.showNetwork;
    if (key === "uptimeSeconds") return p.showUptime;
    return false;
  }));
  const target = resource.resource;
  const prepared = resolveAvailabilityCardMetrics(resource, hosts);
  const metrics = visibleMetrics(prepared.metrics), cardDiskLabel = prepared.cardDiskLabel;
  if (!target) return { ...resource, metrics, cardDiskLabel };
  if ("reference" in target) return { ...resource, metrics, cardDiskLabel, resource: {
    ...target, metrics, status: p.showStatus ? target.status : "unknown", health: "showHealth" in p && p.showHealth ? target.health : "unknown",
  } };
  return { ...resource, metrics, cardDiskLabel, resource: { ...target, metrics, availability: p.showStatus ? target.availability : "unknown",
    storages: p.showDisk ? target.storages.map(item => ({ ...item, metrics: visibleMetrics(item.metrics) })) : [],
    filesystems: p.showDisk || p.cardMetrics?.includes("disk") ? target.filesystems.map(item => ({ ...item, metrics: visibleMetrics(item.metrics) })) : [],
    interfaces: p.showNetwork ? target.interfaces.map(item => ({ ...item, metrics: visibleMetrics(item.metrics) })) : [],
    vms: [],
  } };
}
function resourceKeys(config: ResourceConfig) {
  return [config.resourceType === "host" ? snapshotKeys.hosts : snapshotKeys.containers(config.zabbixHostKey)];
}
export async function readHosts() {
  const batch = await readSnapshotBatch([snapshotKeys.hosts, snapshotKeys.overview]);
  const result = readResult(freshness(snapshotData(batch, snapshotKeys.hosts, z.array(hostSchema), []).map(operationalHost), readResult(null, batch, [snapshotKeys.hosts]).stale), batch, [snapshotKeys.hosts]);
  const overview = snapshotData(batch, snapshotKeys.overview, overviewSnapshotSchema.nullable(), null);
  const effectiveKey = overview?.asgardSummary.host?.hostKey;
  const names = await readDisplayNames(result.data);
  return { ...result, data: (await withAgentCards(result.data)).map(names.host), presentationStatus: names.status, asgardHostKey: result.data.find(host => host.role === "hypervisor" && host.hostKey === effectiveKey)?.hostKey ?? null };
}
export async function readHost(hostKey: string) {
  const key = snapshotKeys.host(hostKey);
  const { hosts, batch } = await readInventory([], [key]);
  const detailed = snapshotData(batch, key, hostSchema.nullable(), null);
  if (detailed && detailed.hostKey !== hostKey) throw new BffError(503, "snapshot_invalid");
  const host = detailed ?? hosts.find(item => item.hostKey === hostKey);
  if (!host) throw new BffError(404, "host_not_found");
  const names = await readDisplayNames(hosts);
  const enriched = (await withAgentCards(hosts)).find(item => item.hostKey === hostKey) ?? host;
  return { ...readResult(names.host(freshness(operationalHost({ ...host, vms: enriched.vms, agentCard: enriched.agentCard }), readResult(null, batch, [key, snapshotKeys.hosts]).stale)), batch, [key, snapshotKeys.hosts]), presentationStatus: names.status };
}
export async function readContainers(hostKey?: string) {
  const { hosts, containers, batch, keys } = await readInventory(hostKey ? [hostKey] : "all");
  if (hostKey && !hosts.some(host => host.hostKey === hostKey)) throw new BffError(404, "host_not_found");
  const names = await readDisplayNames(hosts, containers);
  return { ...readResult(containers.map(names.container), batch, keys.filter(key => key !== snapshotKeys.hosts)), presentationStatus: names.status };
}
export async function readProblems() {
  const { batch, hosts, containers } = await readInventory("all", [snapshotKeys.problems]);
  const names = await readDisplayNames(hosts, containers);
  const problems = withProblemOrigins(operationalProblems(snapshotData(batch, snapshotKeys.problems, z.array(problemSchema), []), hosts).map(names.problem), hosts.map(names.host), containers.map(names.container));
  return { ...readResult(await applyProblemVisibility(problems), batch, [snapshotKeys.problems]), presentationStatus: names.status };
}
export async function readServices(id?: string) {
  const allConfigs = await listResources();
  const configs = id ? allConfigs.filter(config => config.id === id) : allConfigs;
  if (id && !configs.length) throw new BffError(404, "resource_not_found");
  const containerHosts = [...new Set(configs.filter(config => config.resourceType === "docker_container").map(config => config.zabbixHostKey))];
  const current = await readInventory(containerHosts);
  const names = await readDisplayNames(current.hosts, current.containers, allConfigs);
  const resources = configs.map(config => configuredResource(config, { ...current, hosts: current.hosts.map(operationalHost).map(names.host), containers: current.containers.map(names.container) }));
  return { ...readResult(id ? resources[0] : resources, current.batch, configs.flatMap(resourceKeys)), presentationStatus: names.status };
}
export async function readOverview(screenId?: string, view?: "painel") {
  const presentation = await getPresentation();
  const screen = presentation.data.screens.find(item => item.enabled && (!screenId || item.id === screenId));
  if (!screen) throw new BffError(404, "screen_not_found");
  const visibleBlocks = overviewBlocks(screen.blocks, view);
  const includeHighlights = visibleBlocks.some(block => block.type === "highlighted_resources");
  const customRefs = collectCustomAvailabilityRefs(visibleBlocks);
  const needsStorage = visibleBlocks.some(block => block.type === "storage_summary" || (block.type === "highlighted_resources" && effectiveOptions({ ...block, type: "highlighted_resources" }).selection === "default")) || customRefs.some(ref => ref.kind === "storage");
  const customResourceIds = new Set(customRefs.filter(ref => ref.kind === "resource").map(ref => ref.id));
  const customProbeIds = customRefs.filter(ref => ref.kind === "external_service").map(ref => ref.id);
  const customVpsIds = customRefs.filter(ref => ref.kind === "standalone_vps").map(ref => ref.id);
  const customSignalIds = customRefs.filter(ref => ref.kind === "signal_target").map(ref => ref.id);
  const references = new Set(visibleBlocks.flatMap(block => block.resourceConfigId ? [block.resourceConfigId] : []));
  const allConfigs = await listResources();
  const configs = allConfigs.filter(config => {
    if (!config.enabled) return false;
    if (customResourceIds.has(config.id)) return true;
    return config.dashboardEnabled && (includeHighlights || references.has(config.id));
  });
  const containerHosts = [...new Set(configs.filter(config => config.resourceType === "docker_container").map(config => config.zabbixHostKey))];
  const current = await readInventory(visibleBlocks.some(block => block.type === "container_inventory" || block.type === "problems") ? "all" : containerHosts, [snapshotKeys.overview, snapshotKeys.problems, ...(needsStorage ? [snapshotKeys.storages] : [])]);
  const storage = needsStorage ? await readStorages({ batch: current.batch }).catch(() => null) : null;
  const storageItems = storage ? [...storage.data.items, ...storage.data.orphans] : [];
  const storages = new Map(storageItems.flatMap(item => item.configId ? [[item.configId, item] as const] : []));
  const base = freshness(snapshotData(current.batch, snapshotKeys.overview, overviewSnapshotSchema, {
    summary: emptySummary(), asgardSummary: { host: null, vms: [] },
  }), readResult(null, current.batch, current.keys).stale);
  const names = await readDisplayNames(current.hosts, current.containers, allConfigs);
  const memoryPreferences = Object.fromEntries(allConfigs.filter(c => c.enabled && c.resourceType === "host").map(c => [c.zabbixHostKey, hostMetricsPreference(c.presentation)]));
  const named = { ...current, hosts: projectHostMemory(current.hosts, memoryPreferences).map(names.host), containers: current.containers.map(names.container) };
  const resources = configs.map(config => ({ ...cardResource(configuredResource(config, named), named.hosts), linkedVmName: linkedMachineName(config.zabbixHostKey, named.hosts) }));
  const highlightedResources = resources.filter(resource => resource.config.dashboardEnabled);
  const hostMetricsSources = Object.fromEntries(allConfigs
    .filter(config => config.resourceType === "host" && config.enabled)
    .map(config => [config.zabbixHostKey, hostMetricsPreference(config.presentation)]));
  const allProblems = await applyProblemVisibility(withProblemOrigins(operationalProblems(snapshotData(current.batch, snapshotKeys.problems, z.array(problemSchema), []), current.hosts).map(names.problem), named.hosts, named.containers));
  const problems = allProblems.filter(problem => !problem.hiddenFromDashboard);
  base.asgardSummary = { host: base.asgardSummary.host ? names.host(operationalHost(base.asgardSummary.host)) : null, vms: base.asgardSummary.vms.filter(vm => !isVmTemplate(vm)).map(vm => names.vm(projectVmMemory(vm, current.hosts, memoryPreferences))) };
  if (visibleBlocks.some(block => block.type === "asgard_summary")) {
    const hostKey = base.asgardSummary.host?.hostKey ?? (await readScopeSettings().catch(() => null))?.asgardHostKey;
    const matches = allConfigs.filter(config => config.enabled && config.resourceType === "host" && config.zabbixHostKey === hostKey);
    if (matches.length === 1) base.asgardSummary.resourceConfigId = matches[0].id;
  }
  if (base.summary.vms !== null) base.summary.vms = current.batch.snapshots.get(snapshotKeys.hosts) ? current.hosts.reduce((n, host) => n + operationalHost(host).vms.length, 0) : null;
  if (base.summary.problems !== null) base.summary.problems = current.batch.snapshots.get(snapshotKeys.problems) ? allProblems.length : null;
  const probe = await readProbeOverview(visibleBlocks.some(block => block.type === "uptime_list")).catch(() => ({ externalServices: [], uptimeBoard: [] }));
  const standaloneVps = await listHighlightedStandaloneVps().catch(() => []);
  const signalCards = await listHighlightedSignalTargets().catch(() => []);
  const signalServices = await listSignalServiceCards().catch(() => []);
  const signalServicePool = new Map(signalServices.map(item => [item.id, item]));
  const [customProbes, customVps, customSignal] = await Promise.all([
    listProbeCardsByIds(customProbeIds).catch(() => []),
    listStandaloneVpsByIds(customVpsIds).catch(() => []),
    listSignalTargetsByIds(customSignalIds).catch(() => []),
  ]);
  const resourcePool = new Map(resources.map(item => [item.id, item]));
  const probePool = new Map([...probe.externalServices, ...customProbes].map(item => [item.id, item]));
  const vpsPool = new Map([...standaloneVps, ...customVps].map(item => [item.id, item]));
  const signalPool = new Map([...signalCards, ...customSignal].map(item => [item.id, item]));
  const needsSignalFlow = visibleBlocks.some(block => block.type === "signal_flow");
  const needsSummaryJobs = visibleBlocks.some(block => block.type === "summary");
  const signalFlow = (needsSignalFlow || needsSummaryJobs) ? await listSignalFlowTarget().catch(() => null) : null;
  if (needsSummaryJobs) {
    if (signalFlow) {
      const outbox = signalFlow.outboxPending;
      const inbox = signalFlow.inboxPending;
      base.summary.jobsWaiting = outbox == null && inbox == null ? null : (outbox ?? 0) + (inbox ?? 0);
      const ages = [signalFlow.oldestOutboxSeconds, signalFlow.oldestInboxSeconds].filter((value): value is number => value != null);
      base.summary.jobsWaitingOldestSeconds = ages.length ? Math.max(...ages) : null;
    } else {
      base.summary.jobsWaiting = null;
      base.summary.jobsWaitingOldestSeconds = null;
    }
  }
  const blocks: OverviewBlock[] = visibleBlocks.map(block => {
    let data: OverviewBlock["data"] = null;
    let keys: string[] = [];
    if (block.type === "summary") { data = base.summary; keys = [snapshotKeys.overview]; }
    if (block.type === "asgard_summary") { data = base.asgardSummary; keys = [snapshotKeys.overview]; }
    if (block.type === "problems") { data = problems; keys = [snapshotKeys.problems]; }
    if (block.type === "host_inventory") { data = named.hosts.map(operationalHost); keys = [snapshotKeys.hosts]; }
    if (block.type === "container_inventory") { data = named.containers; keys = current.keys.filter(key => key.startsWith("pulse:inventory:containers:")); }
    if (block.type === "highlighted_resources") {
      const options = effectiveOptions({ ...block, type: "highlighted_resources" });
      const panel: AvailabilityPanelData = {
        cards: options.selection === "custom"
          ? buildCustomAvailabilityCards(options.cards, { resources: resourcePool, probes: probePool, vps: vpsPool, signalCards: signalPool, storages, signalServices: signalServicePool })
          : buildDefaultAvailabilityCards(highlightedResources, probe.externalServices, standaloneVps, signalCards, options, storageItems, signalServices),
      };
      data = panel;
      keys = configs.flatMap(resourceKeys);
    }
    if (block.type === "resource_card") {
      data = resources.find(resource => resource.id === block.resourceConfigId) ?? null;
      keys = data && typeof data === "object" && "config" in data ? resourceKeys(data.config) : [];
    }
    const probeBlock = block.type === "uptime_list";
    if (probeBlock) data = probe.uptimeBoard;
    const signalBlock = block.type === "signal_flow";
    if (signalBlock) data = { target: signalFlow };
    if (block.type === "storage_summary") {
      const target = storages.get(effectiveOptions({ ...block, type: "storage_summary" }).storageConfigId) ?? null;
      return { blockId: block.id, type: block.type, options: effectiveOptions(block), data: { target }, availability: target ? "ready" : "no_data", stale: target?.stale ?? true, lastUpdated: storage?.lastUpdated ?? null };
    }
    const result = readResult(data, current.batch, keys);
    const checkedAt = probe.uptimeBoard.reduce<string | null>((latest, item) => item.checkedAt && (!latest || item.checkedAt > latest) ? item.checkedAt : latest, null);
    const signalCheckedAt = signalFlow?.checkedAt ?? null;
    return { blockId: block.id, type: block.type, options: effectiveOptions(block), data, availability: !blockCatalog[block.type].available || (block.type === "resource_card" && !data) ? "unavailable" : probeBlock ? (probe.uptimeBoard.length ? "ready" : "no_data") : signalBlock ? (signalFlow ? "ready" : "no_data") : result.availability, stale: probeBlock || signalBlock ? false : result.stale, lastUpdated: probeBlock ? checkedAt : signalBlock ? signalCheckedAt : result.lastUpdated };
  });
  const data: Overview = { ...base, highlightedResources, problems, screenId: screen.id, presentationRevision: presentation.data.revision, blocks, hostMetricsSources, externalServices: probe.externalServices, uptimeBoard: probe.uptimeBoard, standaloneVps, signalCards };
  return { ...readResult(data, current.batch, current.keys), presentationStatus: names.status };
}
export async function readHistory(resource: History["resource"], window: History["window"] = "1h", signal?: AbortSignal) {
  let target = resource;
  let memoryHosts: Host[] = [];
  let generation: string | null = null;
  let presentation: ResourceConfig["presentation"] | undefined;
  if (resource.type === "configured_resource") {
    const config = await getResource(resource.reference!);
    presentation = config.presentation;
    const inventory = await readInventory(config.resourceType === "docker_container" ? [config.zabbixHostKey] : [], [snapshotKeys.bindings]);
    generation = inventory.batch.generation;
    memoryHosts = inventory.hosts;
    const resolution = resolveResource(config, inventory);
    if (!resolution.resolved || !resolution.target) return queryHistory(resource, window, undefined, { signal, stale: readResult(null, inventory.batch, inventory.keys).stale });
    target = { type: config.resourceType, hostKey: config.zabbixHostKey, reference: "reference" in resolution.target ? resolution.target.reference : null };
  } else {
    const host = (await readHost(resource.hostKey)).data;
    if (resource.type === "vm" && !host.vms.some(vm => vm.vmKey === resource.reference)) throw new BffError(404, "vm_not_found");
  }
  const batch = await readSnapshotBatch([snapshotKeys.bindings]);
  if (generation && batch.generation !== generation) throw new BffError(503, "snapshot_inconsistent");
  if (!memoryHosts.length) {
    const inventory = await readInventory();
    if (inventory.batch.generation !== batch.generation) throw new BffError(503, "snapshot_inconsistent");
    memoryHosts = inventory.hosts;
  }
  const bindings = snapshotData(batch, snapshotKeys.bindings, sourceBindingsSchema, {});
  const preferences = Object.fromEntries((await listResources()).filter(c => c.enabled && c.resourceType === "host").map(c => [c.zabbixHostKey, hostMetricsPreference(c.presentation)]));
  if (presentation) preferences[target.hostKey] = hostMetricsPreference(presentation);
  let source = memoryHistorySource(target, memoryHosts, preferences, bindings);
  if (source && presentation) {
    const p = presentation;
    source = { ...source, bindings: source.bindings.filter(binding => binding.kind === "numeric" ? visibleMetric(binding.key, p) : !!p.showHealthTimeline && !!p.showHealth && (binding.kind === "health" || p.showStatus)) };
  }
  const result = await queryHistory(resource, window, source, { signal, stale: readResult(null, batch, [snapshotKeys.bindings]).stale });
  if (source && "memoryHistoryMissing" in source && source.memoryHistoryMissing && (!presentation || presentation.showMemory)) {
    result.data.series.push({ key: "memoryUsagePercent", unit: "percent", memoryBasis: "available", points: [] });
    result.data.coverageLimited = true;
  }
  return result;
}
