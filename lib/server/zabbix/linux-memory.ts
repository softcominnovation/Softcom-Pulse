import type { Metric, Metrics } from "../../monitoring/contracts.ts";
import type { Binding } from "./bindings.ts";
import type { Item } from "./types.ts";
import { metric, type ObservationContext } from "./observations.ts";

/** Exact Linux template keys only. Proxmox, Docker and parameterized SNMP keys keep their own semantics. */
export function linuxMemory(items: Item[], context: ObservationContext) {
  const bindings: Binding[] = [], metrics: Metrics = {};
  const candidates = (key: string, unit: Metric["unit"], scale = 1, offset = 0) => items
    .filter(item => item.key_ === key && ["0", "3"].includes(item.value_type) && item.units === (unit === "bytes" ? "B" : "%"))
    .map(item => {
      const reading = metric(item, unit, context, scale, offset);
      if (reading.value !== null && ((unit === "percent" && reading.value > 100) || (key.endsWith("[total]") && reading.value <= 0))) {
        reading.value = null; reading.quality = "missing";
      }
      return { item, reading };
    }).sort((a, b) => rank(a.reading) - rank(b.reading) || (b.reading.observedAt ?? "").localeCompare(a.reading.observedAt ?? "") || a.item.itemid.localeCompare(b.item.itemid));
  const total = candidates("vm.memory.size[total]", "bytes")[0];
  const available = candidates("vm.memory.size[available]", "bytes")[0];
  const annotate = (m: Metric, basis: Metric["memoryBasis"] = "available"): Metric => ({ ...m, memoryBasis: basis });
  const bind = (candidate: { item: Item; reading: Metric }, key: string, basis: Metric["memoryBasis"], scale = 1, offset = 0) => {
    const { quality, observedAt, maxGapSeconds } = context.evidence(candidate.item);
    bindings.push({ key, itemid: candidate.item.itemid, valueType: candidate.item.value_type as Binding["valueType"], unit: candidate.reading.unit, scale, offset, kind: "numeric", quality, observedAt, maxGapSeconds, memoryBasis: basis });
  };
  if (total) { metrics.memoryTotalBytes = annotate(total.reading); bind(total, "memoryTotalBytes", "available"); }
  if (available) { metrics.memoryAvailableBytes = annotate(available.reading); bind(available, "memoryAvailableBytes", "available"); }
  for (const [key, field, unit] of [["vm.memory.size[used]", "memoryNonFreeBytes", "bytes"], ["vm.memory.size[pused]", "memoryNonFreePercent", "percent"]] as const) {
    const raw = candidates(key, unit)[0];
    if (raw) { metrics[field] = annotate(raw.reading, "nonfree"); bind(raw, field, "nonfree"); }
  }
  const a = total?.reading, b = available?.reading;
  let derived: Metric | undefined;
  if (a && b) {
    const valid = a.value !== null && a.value > 0 && b.value !== null && b.value >= 0 && b.value <= a.value;
    const observed = [a.observedAt, b.observedAt].filter((v): v is string => !!v).sort();
    const used: Metric = {
      value: valid ? a.value! - b.value! : null, unit: "bytes", memoryBasis: "available",
      quality: !valid ? (a.quality === "unsupported" || b.quality === "unsupported" ? "unsupported" : "missing") : a.quality === "fresh" && b.quality === "fresh" ? "fresh" : "stale",
      observedAt: observed.length === 2 ? observed[0] : null,
      sampleObservedAt: observed.length === 2 ? [a.sampleObservedAt ?? a.observedAt!, b.sampleObservedAt ?? b.observedAt!].sort()[1] : undefined,
      validUntil: a.validUntil && b.validUntil ? [a.validUntil, b.validUntil].sort()[0] : null,
    };
    metrics.memoryUsedBytes = used;
    derived = { ...used, value: valid ? used.value! / a.value! * 100 : null, unit: "percent" };
  }
  const choices = [
    ...candidates("vm.memory.util", "percent").map(c => ({ ...c, priority: 0, scale: 1, offset: 0 })),
    ...candidates("vm.memory.utilization", "percent").map(c => ({ ...c, priority: 1, scale: 1, offset: 0 })),
    ...candidates("vm.memory.size[pavailable]", "percent", -1, 100).map(c => ({ ...c, priority: 2, scale: -1, offset: 100 })),
    ...(derived ? [{ reading: derived, item: undefined, priority: 3, scale: 1, offset: 0 }] : []),
  ].sort((a, b) => rank(a.reading) - rank(b.reading) || a.priority - b.priority);
  const selected = choices[0];
  if (selected) {
    metrics.memoryUsagePercent = annotate(selected.reading);
    if (selected.item) bind({ ...selected, item: selected.item }, "memoryUsagePercent", "available", selected.scale, selected.offset);
  }
  // An explicit missing operational metric prevents legacy non-free ratios from becoming a silent fallback.
  metrics.memoryUsagePercent ??= { value: null, unit: "percent", quality: "missing", observedAt: null, memoryBasis: "available" };
  return { metrics, bindings };
}
function rank(metric: Metric) {
  return metric.value !== null && metric.quality === "fresh" ? 0 : metric.value !== null && metric.quality === "stale" ? 1 : 2;
}
