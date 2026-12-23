import { cardMetricsSchema } from "../config/agent-monitoring.ts";
import { z } from "zod";
import { hostKeySchema, historyRangeSchema, resourceConfigSchema, type ResourceConfig } from "../config/resources.ts";
import type { BlockType } from "../config/presentation.ts";
import type { StorageView } from "../storage/contracts.ts";

export const isoSchema = z.iso.datetime({ offset: true });
export const memoryBasisSchema = z.enum(["available", "nonfree", "hypervisor", "legacy"]);
const name = z.string().min(1).max(512);
const opaqueId = z.string().min(1).max(256);
export const metricSchema = z.object({
  value: z.number().finite().nullable(), unit: z.enum(["percent", "bytes", "bytes/s", "bits/s", "seconds", "count"]),
  observedAt: isoSchema.nullable(), quality: z.enum(["fresh", "stale", "missing", "unsupported"]),
  sampleObservedAt: isoSchema.optional(), validUntil: isoSchema.nullable().optional(),
  memoryBasis: memoryBasisSchema.optional(),
}).refine(metric => metric.value === null || (metric.observedAt !== null && ["fresh", "stale"].includes(metric.quality)));
export const metricsSchema = z.object({
  cpuUsagePercent: metricSchema.optional(), provisionedCpuCount: metricSchema.optional(), osCpuCount: metricSchema.optional(), memoryUsedBytes: metricSchema.optional(), memoryTotalBytes: metricSchema.optional(),
  memoryUsagePercent: metricSchema.optional(), diskUsedBytes: metricSchema.optional(), diskTotalBytes: metricSchema.optional(),
  diskUsagePercent: metricSchema.optional(), diskReadBytesPerSecond: metricSchema.optional(), diskWriteBytesPerSecond: metricSchema.optional(),
  networkReceiveBitsPerSecond: metricSchema.optional(), networkTransmitBitsPerSecond: metricSchema.optional(), uptimeSeconds: metricSchema.optional(),
  restartCount: metricSchema.optional(),
  memoryAvailableBytes: metricSchema.optional(), memoryNonFreeBytes: metricSchema.optional(), memoryNonFreePercent: metricSchema.optional(),
});
const evidenceSchema = z.object({ source: z.literal("zabbix"), observedAt: isoSchema.nullable(), basis: z.enum(["item", "discovery", "configuration", "unknown"]), validUntil: isoSchema.nullable().optional() });
const observedAvailability = z.enum(["reachable", "unreachable", "unknown"]);
const presentationFields = {
  displayName: name.optional(), presentationStatus: z.enum(["ready", "unavailable"]).optional(), nameConflict: z.boolean().optional(),
  resourceConfigurations: z.array(z.object({ id: z.uuid(), displayName: z.string().nullable(), enabled: z.boolean(), dashboardEnabled: z.boolean() })).optional(),
};
const provisionedDiskSchema = z.object({ pool: z.string(), volume: z.string(), bytes: z.number().finite().nonnegative() });
const diskInventorySchema = z.object({ disks: z.array(provisionedDiskSchema), complete: z.boolean(), evidence: metricSchema, template: z.boolean().optional() });
const asgardCapacitySchema = z.object({
  usedBytes: metricSchema.optional(), totalBytes: metricSchema.optional(), usagePercent: metricSchema.optional(),
  included: z.number().int().nonnegative(), excluded: z.number().int().nonnegative(), missing: z.number().int().nonnegative(),
  complete: z.boolean(), estimated: z.boolean().optional(),
});
export const vmSchema = z.object({
  ...presentationFields,
  vmKey: opaqueId, vmId: z.string().max(64).nullable(), name, parentHostKey: hostKeySchema,
  state: z.enum(["running", "stopped", "paused", "unknown"]), metrics: metricsSchema,
  displayMemory: metricsSchema.pick({ memoryUsagePercent: true, memoryUsedBytes: true, memoryTotalBytes: true }).optional(),
  diskInventory: diskInventorySchema.optional(),
  linuxHostKey: hostKeySchema.nullable(), evidence: evidenceSchema,
});
const deviceSchema = z.object({ key: opaqueId, name, filesystemType: z.string().nullable().optional(), metrics: metricsSchema });
const asgardAgentStorageSourceSchema = z.object({ vmKey: opaqueId, hostKey: hostKeySchema, filesystems: z.array(deviceSchema) });
const capacitySchema = z.object({ coverage: z.enum(["complete", "incomplete", "unconfigured"]), label: z.string(), filesystemKeys: z.array(z.string()), usedBytes: metricSchema.optional(), totalBytes: metricSchema.optional(), usagePercent: metricSchema.optional(), availableBytes: metricSchema.optional() });
export const hostSchema = z.object({
  agentCard: z.object({ capacity: capacitySchema, cardMetrics: cardMetricsSchema.optional(), metricsSource: z.enum(["agent", "hypervisor", "auto"]) }).optional(),
  ...presentationFields,
  hostKey: hostKeySchema, name, role: z.enum(["hypervisor", "linux", "unknown"]), availability: observedAvailability,
  metrics: metricsSchema.extend({ cpuCount: metricSchema.optional() }), storages: z.array(deviceSchema), filesystems: z.array(deviceSchema), interfaces: z.array(deviceSchema),
  asgardEffectiveStorage: asgardCapacitySchema.optional(), asgardProvisionedStorage: asgardCapacitySchema.optional(),
  asgardAgentStorageSources: z.array(asgardAgentStorageSourceSchema).optional(),
  vms: z.array(vmSchema), evidence: evidenceSchema,
}).transform(({ metrics, ...host }) => {
  const { cpuCount, ...explicit } = metrics;
  return { ...host, metrics: { ...explicit, ...(host.role === "linux" && !explicit.osCpuCount && cpuCount ? { osCpuCount: cpuCount } : {}) } };
});
export const containerSchema = z.object({
  ...presentationFields,
  reference: opaqueId, hostKey: hostKeySchema, name, image: z.string().max(1024).nullable(),
  status: z.enum(["running", "stopped", "paused", "restarting", "created", "removing", "dead", "unknown"]),
  health: z.enum(["healthy", "unhealthy", "starting", "not_configured", "unknown"]),
  healthReason: z.enum(["observed", "missing", "unsupported", "stale", "unrecognized"]).optional(),
  healthObservedAt: isoSchema.nullable().optional(), healthValidUntil: isoSchema.nullable().optional(),
  metrics: metricsSchema, evidence: evidenceSchema,
});
export const resourceReferenceSchema = z.object({
  type: z.enum(["host", "vm", "docker_container", "configured_resource"]),
  hostKey: hostKeySchema, reference: opaqueId.nullable(),
});
export const problemSchema = z.object({
  resourceDisplayName: z.string().optional(),
  hiddenFromDashboard: z.boolean().optional(),
  origin: z.object({
    eventId: z.string().max(64).optional(), triggerId: z.string().max(64).optional(),
    hostName: name.optional(), vmName: name.optional(), vmId: z.string().max(64).nullable().optional(),
    hypervisorName: name.optional(), containerName: name.optional(),
    containerStatus: containerSchema.shape.status.optional(), containerHealth: containerSchema.shape.health.optional(),
    observedAt: isoSchema.nullable().optional(), healthObservedAt: isoSchema.nullable().optional(),
  }).optional(),
  id: opaqueId, resource: resourceReferenceSchema, description: z.string().max(4096), displayDescription: z.string().max(4096).optional(),
  severity: z.number().int().min(0).max(5), visualState: z.enum(["info", "warning", "critical", "unknown"]), startedAt: isoSchema,
});
const count = z.number().int().nonnegative().nullable();
export const summarySchema = z.object({
  hostsKnown: count, hostsReachable: count, vms: count, containersRunning: count, containersStopped: count, containersTotal: count.optional(),
  problems: count, criticalAffected: count,
  /** Signal pipeline pending (outbox + inbox); filled on overview, not by Zabbix collector. */
  jobsWaiting: count.optional(),
  jobsWaitingOldestSeconds: z.number().int().nonnegative().nullable().optional(),
});
export const asgardSummarySchema = z.object({ host: hostSchema.nullable(), vms: z.array(vmSchema), resourceConfigId: z.uuid().optional() });
export const overviewSnapshotSchema = z.object({ summary: summarySchema, asgardSummary: asgardSummarySchema });
export const historySchema = z.object({
  resource: resourceReferenceSchema, window: historyRangeSchema, source: z.enum(["history", "trends"]),
  technicalReference: opaqueId.optional(), coverageLimited: z.boolean().optional(),
  series: z.array(z.object({ memoryBasis: memoryBasisSchema.optional(), key: name, unit: metricSchema.shape.unit, aggregation: z.enum(["last_min_max", "hourly_average"]).optional(),
    points: z.array(z.object({ timestamp: isoSchema, value: z.number().finite().nullable(), min: z.number().finite().nullable().optional(), max: z.number().finite().nullable().optional() })).max(1000) })),
  states: z.array(z.object({ key: z.enum(["health", "status"]), aggregation: z.literal("worst_state"), coverageLimited: z.boolean(),
    segments: z.array(z.object({ from: isoSchema, to: isoSchema, state: name, observedAt: isoSchema.nullable() })).max(1000) })).optional(),
});
export type Metric = z.infer<typeof metricSchema>;
export type Metrics = z.infer<typeof metricsSchema>;
export type Host = z.infer<typeof hostSchema>;
export type VirtualMachine = z.infer<typeof vmSchema>;
export type Container = z.infer<typeof containerSchema>;
export type Problem = z.infer<typeof problemSchema>;
export type Summary = z.infer<typeof summarySchema>;
export type AsgardSummary = z.infer<typeof asgardSummarySchema>;
export type History = z.infer<typeof historySchema>;
export type Availability = "ready" | "no_data" | "unavailable";
export type ReadResult<T> = { presentationStatus?: "ready" | "unavailable"; data: T; availability: Availability; stale: boolean; lastUpdated: string | null; refreshAfterMs: number };
export type ConfiguredResource = {
  id: string; config: ResourceConfig; resolved: boolean; resolution: "resolved" | "missing" | "ambiguous";
  resource: Host | Container | null; metrics: Metrics; linkedVmName?: string; cardDiskLabel?: string;
};
export const configuredResourceSchema = z.object({ id: z.uuid(), config: resourceConfigSchema, resolved: z.boolean(), resolution: z.enum(["resolved", "missing", "ambiguous"]), resource: z.union([hostSchema, containerSchema]).nullable(), metrics: metricsSchema, cardDiskLabel: z.string().max(160).optional() });
export const vmWorkloadsSchema = z.object({ vm: vmSchema, association: z.enum(["linked", "unlinked", "host_unavailable"]), containers: z.array(containerSchema), configuredServices: z.array(configuredResourceSchema) });
export type VmWorkloads = z.infer<typeof vmWorkloadsSchema>;
export type SignalServiceCard = {
  id: string; targetId: string; displayName: string; servicePrefix: string; critical: boolean; displayOrder: number;
  enabled: boolean; dashboardEnabled: boolean; panelEnabled: boolean; flowKpi: "database" | "redis" | null;
  cardMetrics?: import("../config/agent-monitoring.ts").CardMetric[]; disk?: number | null;
  kpiLabel: string; tone: "good" | "warn" | "bad" | "unknown"; hostKey: string | null; vmName: string | null;
  cpu: number | null; memory: number | null; uptimeSeconds: number | null; reason: string;
};
export type SignalFlowBlockData = {
  target: {
    id: string; displayName: string; description: string | null; state: number; latencyMs: number | null;
    readyStatus: string | null; workerStatus: string | null; activeInstances: number | null; strip: number[];
    checkedAt: string | null; outboxPending: number | null; inboxPending: number | null;
    outboxDead: number | null; inboxDead: number | null; oldestOutboxSeconds: number | null;
    oldestInboxSeconds: number | null; checks: Record<string, unknown> | null;
    flowKpis?: { id: string; displayName: string; flowKpi: "database" | "redis" | null; kpiLabel: string; tone: "good" | "warn" | "bad" | "unknown"; healthNote?: string | null }[];
  } | null;
};
export type ProbeCard = {
  id: string; displayName: string; description: string | null; serviceType: string | null; displayOrder: number; critical: boolean; dashboardEnabled: boolean; paused: boolean; progressStartedAt: string | null;
  reason: number | null; latencyMs: number | null; checkedAt: string | null; httpStatus: number | null; certNotAfter: string | null;
  uptime24h: { available: number; total: number } | null; strip: number[];
};
export type SignalOverviewCard = {
  id: string; displayName: string; description: string | null; critical: boolean; displayOrder: number;
  enabled: boolean; state: number; latencyMs: number | null; readyStatus: string | null; workerStatus: string | null;
  activeInstances: number | null; strip: number[];
  uptime24h: { available: number; total: number } | null; checkedAt: string | null;
};
/** Per-block availability payload (default or custom). Prefer over joining global pools. */
export type AvailabilityPanelData = {
  cards: Array<
    | { kind: "resource"; item: ConfiguredResource }
    | { kind: "external_service"; item: ProbeCard }
    | { kind: "standalone_vps"; item: import("../config/standalone-vps.ts").StandaloneVpsHighlight }
    | { kind: "signal_target"; item: SignalOverviewCard }
    | { kind: "storage"; item: StorageView }
    | { kind: "signal_service"; item: SignalServiceCard }
  >;
};
export type StorageBlockData = { target: StorageView | null };
export type OverviewBlock = Omit<ReadResult<Summary | AsgardSummary | ConfiguredResource | ConfiguredResource[] | Problem[] | Host[] | Container[] | ProbeCard[] | SignalFlowBlockData | StorageBlockData | AvailabilityPanelData | null>, "refreshAfterMs"> & { blockId: string; type: BlockType; options?: Record<string, unknown> };
export type Overview = {
  summary: Summary; highlightedResources: ConfiguredResource[]; problems: Problem[]; asgardSummary: AsgardSummary;
  screenId: string; presentationRevision: number; blocks: OverviewBlock[];
  /** Per hostKey preference for CPU/RAM on Infra host-cards (from host resource presentation). */
  hostMetricsSources?: Record<string, "auto" | "agent" | "hypervisor">;
  externalServices?: ProbeCard[]; uptimeBoard?: ProbeCard[];
  standaloneVps?: import("../config/standalone-vps.ts").StandaloneVpsHighlight[];
  signalCards?: SignalOverviewCard[];
};
export function emptySummary(): Summary {
  return {
    hostsKnown: null, hostsReachable: null, vms: null, containersRunning: null, containersStopped: null,
    problems: null, criticalAffected: null, jobsWaiting: null, jobsWaitingOldestSeconds: null,
  };
}
