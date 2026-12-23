import "server-only";
import type { AsgardStorageConfig } from "../../config/asgard-storage.ts";
import type { Host } from "../../monitoring/contracts.ts";
import { asgardCoverage } from "../../monitoring/asgard-storage.ts";
import { recoveryLimit } from "../../notifications/usage.ts";
import { asgardStorageUsageRule } from "./usage-rule.ts";
import { safelyRecordNotifications, type NotificationObservation } from "./engine.ts";
import type { NotificationTarget } from "./targets.ts";

export function asgardStorageObservation(host: Host, config: AsgardStorageConfig, target: NotificationTarget, checkedAt: number, scopeRevision: number): NotificationObservation | null {
  const limit = config.settings.warningPercent, rule = asgardStorageUsageRule(config);
  if (limit === null || !rule || target.kind !== "resource" || target.identity.hostKey !== host.hostKey || asgardStorageUsageRule(target.identity.asgardStorage) !== rule) return null;
  const capacity = host.asgardEffectiveStorage, metric = capacity?.usagePercent;
  const sampleAt = Date.parse(metric?.sampleObservedAt ?? metric?.observedAt ?? "") || 0;
  const validUntil = Date.parse(metric?.validUntil ?? "") || 0;
  const valid = capacity?.complete && metric?.quality === "fresh" && metric.value !== null && validUntil > checkedAt && sampleAt <= checkedAt;
  return { key: "metric:asgard-effective-disk", family: "metrics", source: "zabbix", eventType: "usage", messageCode: "usage_asgard_disk",
    observation: { epoch: target.epoch, fingerprint: `asgard-disk:${sampleAt}`, checkedAt, observedAt: sampleAt, validUntil, state: "unknown", severity: "warning", sourceSeverity: null, confirmation: "explicit" },
    usage: { metric: "disk", limit, rule, definition: "asgard-effective-v1", scopeRevision, sampleAt, token: JSON.stringify([sampleAt, metric?.value]), value: valid ? metric!.value : null, validUntil },
    metricContext: valid ? { metric: "disk", basis: "asgard-effective", valuePercent: metric!.value!, thresholdPercent: limit, recoveryPercent: recoveryLimit(limit), source: "agent", observedAt: metric!.observedAt!, coverage: asgardCoverage(capacity).slice(0, 120), usedBytes: capacity!.usedBytes!.value!, totalBytes: capacity!.totalBytes!.value! } : undefined,
  };
}
export async function recordAsgardStorageUsage(host: Host, config: AsgardStorageConfig, targets: NotificationTarget[], checkedAt: number, scopeRevision: number, signal?: AbortSignal) {
  const relevant = targets.filter(target => target.kind === "resource" && target.identity.hostKey === host.hostKey && target.identity.resourceType === "host");
  if (relevant.length !== 1) return;
  const row = asgardStorageObservation(host, config, relevant[0], checkedAt, scopeRevision);
  if (row) await safelyRecordNotifications(relevant[0], [row], [], signal);
}
