import type { CardMetric } from "../config/agent-monitoring.ts";
import { storageStatus } from "../storage/presentation.ts";
import { effectiveOptions } from "../config/presentation.ts";
import { isAvailabilityPanelData, resolveAvailabilityPanel, type AvailabilityPanelCard } from "../dashboard/availability-cards.ts";
import { metricValue, number } from "../dashboard/format.ts";
import { currentMetric, serviceAvailability } from "../dashboard/service-availability.ts";
import type { Metric, Overview } from "../monitoring/contracts.ts";
import { probeStatus } from "../probe/status.ts";
import { signalStateLabel, signalStateTone } from "../signal/labels.ts";
import { vpsAvailability, vpsCardValues, vpsMonitorLabel } from "../vps/labels.ts";

export type ServiceReading = { text: string; percent: number | null };

export type PanelServiceRow = {
  key: string;
  name: string;
  type: string;
  status: { label: string; tone: string };
  disk: ServiceReading;
  cpu: ServiceReading;
  ram: ServiceReading;
};

const missing: ServiceReading = { text: "—", percent: null };
const noMetrics = { disk: missing, cpu: missing, ram: missing };
const paused = { label: "Pausado", tone: "unknown" };

function reading(stale: boolean, now: number, primary?: Metric, fallback?: Metric) {
  for (const sample of [primary, fallback]) {
    if (sample && Number.isFinite(sample.value) && currentMetric(sample, stale, now)) {
      return { text: metricValue(sample), percent: sample.unit === "percent" ? sample.value : null };
    }
  }
  return missing;
}

function percentReadings(values: Record<CardMetric, number | null>, slots?: readonly CardMetric[] | null) {
  const get = (kind: CardMetric): ServiceReading => {
    const value = values[kind];
    return Number.isFinite(value) && (!slots || slots.includes(kind)) ? { text: `${number(value, 1)}%`, percent: value } : missing;
  };
  return { disk: get("disk"), cpu: get("cpu"), ram: get("memory") };
}

function serviceRow(card: AvailabilityPanelCard, key: string, stale: boolean, now: number): PanelServiceRow {
  switch (card.kind) {
    case "resource": {
      const { config, resource, resolved, metrics } = card.item;
      const { cardMetrics, showCpu, showDisk, showMemory } = config.presentation;
      const host = resource && "role" in resource;
      const type = config.resourceType === "host" ? (host && resource.role === "linux" ? "Host · Agent" : "Host") : "Container";
      const unavailable = stale || !config.enabled || !resolved || !resource;
      return {
        key,
        name: config.displayName ?? resource?.displayName ?? resource?.name ?? config.zabbixHostKey,
        type: config.serviceType ?? type,
        status: serviceAvailability(card.item, stale, now),
        disk: (cardMetrics?.includes("disk") ?? showDisk) ? reading(unavailable, now, metrics.diskUsagePercent, metrics.diskUsedBytes) : missing,
        cpu: (cardMetrics?.includes("cpu") ?? showCpu) ? reading(unavailable, now, metrics.cpuUsagePercent) : missing,
        ram: (cardMetrics?.includes("memory") ?? showMemory) ? reading(unavailable, now, metrics.memoryUsagePercent, metrics.memoryUsedBytes) : missing,
      };
    }
    case "standalone_vps": {
      const item = card.item;
      const status = (item.enabled && vpsMonitorLabel(item.monitorState)) || vpsAvailability(item.enabled);
      return { key, name: item.name, type: "VPS", status, ...percentReadings(vpsCardValues(item, now), item.cardMetrics) };
    }
    case "storage": {
      const item = card.item;
      const old = stale || item.stale;
      const unavailable = old || !item.monitoringEnabled || item.resolution !== "resolved";
      const slots = item.cardMetrics;
      return {
        key, name: item.displayName, type: "Storage", status: storageStatus({ ...item, stale: old }, now),
        disk: !slots || slots.includes("disk") ? reading(unavailable, now, item.capacity.usagePercent, item.capacity.usedBytes) : missing,
        cpu: !slots || slots.includes("cpu") ? reading(unavailable, now, item.metrics.cpuUsagePercent) : missing,
        ram: !slots || slots.includes("memory") ? reading(unavailable, now, item.metrics.memoryUsagePercent) : missing,
      };
    }
    case "signal_service": {
      const item = card.item;
      const status = item.enabled ? { label: item.kpiLabel, tone: item.tone } : paused;
      return { key, name: item.displayName, type: "Serviço Signal", status,
        ...(item.enabled ? percentReadings({ cpu: item.cpu, memory: item.memory, disk: item.disk ?? null }, item.cardMetrics) : noMetrics) };
    }
    case "external_service": {
      const item = card.item;
      const { label, tone } = item.paused ? paused : probeStatus(item.reason);
      return { key, name: item.displayName, type: item.serviceType?.trim() || "Aplicação", status: { label, tone }, ...noMetrics };
    }
    case "signal_target": {
      const item = card.item;
      const status = item.enabled === false ? paused : { label: signalStateLabel(item.state), tone: signalStateTone(item.state) };
      return { key, name: item.displayName, type: "Signal", status, ...noMetrics };
    }
  }
}

export function panelServiceRows(data: Overview, stale: boolean, now: number): PanelServiceRow[] {
  const rows: PanelServiceRow[] = [];
  const seen = new Set<string>();
  for (const block of data.blocks) {
    if (block.type !== "highlighted_resources" || !block.data) continue;
    const { cards } = isAvailabilityPanelData(block.data) ? block.data : resolveAvailabilityPanel(
      block.data, effectiveOptions({ type: block.type, options: block.options }),
      { probes: data.externalServices ?? [], vps: data.standaloneVps ?? [], signalCards: data.signalCards ?? [] },
    );
    for (const card of cards) {
      const key = `${card.kind}:${card.kind === "storage" ? card.item.storageKey : card.item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(serviceRow(card, key, stale || block.stale, now));
    }
  }
  return rows;
}
