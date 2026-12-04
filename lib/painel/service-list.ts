import { effectiveOptions } from "../config/presentation.ts";
import { isAvailabilityPanelData, resolveAvailabilityPanel, type AvailabilityPanelCard } from "../dashboard/availability-cards.ts";
import { metricValue, number } from "../dashboard/format.ts";
import { currentMetric, serviceAvailability } from "../dashboard/service-availability.ts";
import type { Metric, Overview } from "../monitoring/contracts.ts";
import { probeStatus } from "../probe/status.ts";
import { signalStateLabel, signalStateTone } from "../signal/labels.ts";
import { vpsAvailability, vpsMonitorLabel } from "../vps/labels.ts";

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

function serviceRow(card: AvailabilityPanelCard, key: string, stale: boolean, now: number): PanelServiceRow {
  switch (card.kind) {
    case "resource": {
      const { config, resource, resolved, metrics } = card.item;
      const { showCpu, showDisk, showMemory } = config.presentation;
      const host = resource && "role" in resource;
      const type = config.resourceType === "host" ? (host && resource.role === "linux" ? "Host · Agent" : "Host") : "Container";
      const unavailable = stale || !config.enabled || !resolved || !resource;
      return {
        key,
        name: config.displayName ?? resource?.displayName ?? resource?.name ?? config.zabbixHostKey,
        type: config.serviceType ?? type,
        status: serviceAvailability(card.item, stale, now),
        disk: showDisk ? reading(unavailable, now, metrics.diskUsagePercent, metrics.diskUsedBytes) : missing,
        cpu: showCpu ? reading(unavailable, now, metrics.cpuUsagePercent) : missing,
        ram: showMemory ? reading(unavailable, now, metrics.memoryUsagePercent, metrics.memoryUsedBytes) : missing,
      };
    }
    case "standalone_vps": {
      const item = card.item;
      const online = item.enabled && item.monitorConfigured && !item.monitorPaused && item.monitorState === "up" && item.checkedAt;
      const percent = (value: number | null) => online && Number.isFinite(value) ? { text: `${number(value, 1)}%`, percent: value } : missing;
      const status = (item.enabled && vpsMonitorLabel(item.monitorState)) || vpsAvailability(item.enabled);
      return { key, name: item.name, type: "VPS", status, disk: percent(item.diskPercent), cpu: percent(item.cpuPercent), ram: percent(item.memoryPercent) };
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
      const key = `${card.kind}:${card.item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(serviceRow(card, key, stale || block.stale, now));
    }
  }
  return rows;
}
