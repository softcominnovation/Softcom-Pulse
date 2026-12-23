import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultIntegrityConfig, integrityAsgardRef, integrityRuleKeys } from "../lib/notifications/integrity.ts";
import { evaluateIntegrity } from "../lib/server/monitoring-health/supervisor.ts";
import { periodicEvidence } from "../lib/server/monitoring-health/inventory.ts";
import { integrityTargetId } from "../lib/server/monitoring-health/store.ts";
import { webhookEligibleSql } from "../lib/server/notifications/database.ts";

const now = 2_000_000, before = now - 600_000;
const healthy = { observedAt: now - 1000, validUntil: now + 60000, state: "current" };
const stale = { observedAt: before, validUntil: before + 120000, state: "missing" };
const resource = (key, evidence = healthy, refs = [], proxyId) => ({ key, name: key, hostKey: key, evidence, refs, proxyId });
const beat = { checkedAt: now, lastSuccess: now, failedSince: 0, error: null };
function input(...rules) {
  const config = defaultIntegrityConfig(); config.revision = 1;
  for (const rule of rules) { config.settings.rules[rule].enabled = true; config.since[rule] = before; }
  const asgard = resource("ASGARD", healthy, [integrityAsgardRef]);
  return { config, now, inventory: { checkedAt: now, asgard, hosts: [asgard, resource("agent")], vms: [], storages: [], proxies: [] }, workers: { collector: beat, probe: beat, vps: beat, signal: beat, dispatcher: beat }, targets: [], webhook: { active: true, terminalAt: 0, deliveredAt: now - 1000, backlogAt: 0, outcome: null } };
}
const byRule = (data, rule) => evaluateIntegrity(data).filter(finding => finding.rule === rule);

test("integrity starts disabled, and the fallback ASGARD anchor matches its stable target ID", () => {
  assert.ok(integrityRuleKeys.every(rule => !defaultIntegrityConfig().settings.rules[rule].enabled));
  assert.equal(`integrity:${integrityTargetId("asgard:asgard")}`, integrityAsgardRef);
  assert.deepEqual(evaluateIntegrity(input()), []);
});
test("periodic evidence never refreshes an old timestamp or treats an unsupported/absent cadence as current", () => {
  const metric = { observedAt: new Date(before).toISOString(), validUntil: new Date(before + 120000).toISOString(), quality: "stale" };
  assert.deepEqual(periodicEvidence([metric], now), stale);
  assert.equal(periodicEvidence([{ ...metric, quality: "unsupported" }], now).state, "unknown");
  assert.equal(periodicEvidence([{ ...metric, validUntil: null }], now).state, "unknown");
  assert.equal(periodicEvidence([{ observedAt: new Date(now + 1000).toISOString(), validUntil: new Date(now + 2000).toISOString() }], now).state, "unknown");
});
test("ASGARD missing metrics, grace and recovery use the original evidence time", () => {
  const data = input("asgard"); data.inventory.asgard.evidence = stale;
  assert.equal(byRule(data, "asgard")[0].state, "unavailable");
  data.config.since.asgard = now - 2000;
  assert.equal(byRule(data, "asgard")[0].state, "unknown");
  data.inventory.asgard.evidence = healthy;
  assert.equal(byRule(data, "asgard")[0].state, "healthy");
  data.inventory.asgard.evidence = { ...stale, state: "suppressed" };
  assert.equal(byRule(data, "asgard")[0].state, "suppressed");
});
test("Zabbix API failure produces one primary diagnosis rather than new ASGARD/worker incidents", () => {
  const data = input("zabbix", "asgard", "collection", "worker");
  data.workers.collector = { checkedAt: now, lastSuccess: before, failedSince: before, error: "zabbix_unavailable" };
  data.inventory.asgard.evidence = stale;
  assert.equal(byRule(data, "zabbix")[0].state, "unavailable");
  assert.equal(byRule(data, "asgard")[0].state, "unknown");
  assert.equal(byRule(data, "worker").find(f => f.key === "collector").state, "unknown");
  data.workers.collector = beat;
  assert.equal(byRule(data, "zabbix")[0].state, "healthy");
  assert.equal(byRule(data, "asgard")[0].state, "unavailable");
});
test("a responding API with expired telemetry is a distinct collection condition", () => {
  const data = input("zabbix", "collection", "asgard");
  data.inventory.hosts.forEach(host => host.evidence = stale);
  assert.equal(byRule(data, "zabbix")[0].state, "healthy");
  assert.equal(byRule(data, "collection")[0].state, "unavailable");
  assert.equal(byRule(data, "asgard")[0].state, "unknown");
  data.inventory.hosts[1].evidence = healthy;
  assert.equal(byRule(data, "collection")[0].state, "healthy");
  assert.equal(byRule(data, "asgard")[0].state, "unavailable");
});
test("proxy last contact is correlated by identity; inaccessible proxy lookup is not a confirmed outage", () => {
  const data = input("proxy", "asgard", "collection");
  data.inventory.asgard.proxyId = "11";
  data.inventory.asgard.evidence = stale;
  data.inventory.proxies = [{ id: "11", name: "heimdall", lastAccess: before, refs: [integrityAsgardRef], hosts: ["ASGARD"] }];
  assert.equal(byRule(data, "proxy")[0].state, "unavailable");
  assert.equal(byRule(data, "asgard")[0].state, "unknown");
  data.inventory.proxies = null;
  assert.equal(byRule(data, "proxy").length, 0);
  assert.equal(byRule(data, "asgard")[0].state, "unavailable");
});
test("proxy coverage fallback groups missing samples while another source stays healthy", () => {
  const data = input("proxy", "collection", "asgard");
  data.inventory.asgard.evidence = stale; data.inventory.asgard.proxyId = "11";
  data.inventory.hosts.push(resource("agent-on-proxy", stale, [], "11"));
  data.inventory.hosts.push(resource("other-proxy", healthy, [], "12"));
  data.inventory.proxies = null;
  const group = byRule(data, "collection").find(item => item.key === "proxy-coverage:11");
  assert.equal(group.state, "unavailable"); assert.equal(group.reason, "proxy_metrics_stale");
  assert.equal(byRule(data, "proxy").length, 0); assert.equal(byRule(data, "asgard")[0].state, "unknown");
  assert.equal(byRule(data, "collection").find(item => item.key === "proxy-coverage:12").state, "healthy");
});
test("critical Storage, one VM and simultaneous explicitly selected VMs are evaluated separately", () => {
  const data = input("storage", "vm", "group");
  const storageRef = "storage:00000000-0000-4000-8000-000000000001";
  data.targets = [{ ref: storageRef, kind: "storage", critical: true, enabled: true, identity: {} }];
  data.inventory.storages = [resource("S3", stale, [storageRef])];
  data.config.settings.vmKeys = ["vm1", "vm2"];
  data.inventory.vms = [resource("vm1", stale), resource("vm2")];
  assert.equal(byRule(data, "storage")[0].state, "unavailable");
  assert.equal(byRule(data, "vm").find(f => f.key === "vm1").state, "unavailable");
  data.inventory.vms[1].evidence = { ...stale };
  assert.equal(byRule(data, "group")[0].state, "unavailable");
  assert.ok(byRule(data, "vm").every(f => f.state === "unknown"));
  data.inventory.vms[1].evidence = { ...healthy, state: "suppressed" };
  assert.equal(byRule(data, "vm").find(f => f.key === "vm2").state, "suppressed");
});
test("worker watchdog identifies a stopped Collector and a continuously failing first cycle", () => {
  const data = input("worker");
  data.workers.collector = { ...beat, checkedAt: before, lastSuccess: before };
  data.workers.probe = { checkedAt: now, lastSuccess: 0, failedSince: before, error: "worker_failed" };
  assert.equal(byRule(data, "worker").find(f => f.key === "collector").state, "unavailable");
  assert.equal(byRule(data, "worker").find(f => f.key === "probe").state, "unavailable");
  assert.equal(byRule(data, "worker").find(f => f.key === "signal").state, "healthy");
});
test("fresh repeated stopped state confirms an explicitly expected VM using its failure onset", () => {
  const data = input("vm"); data.config.settings.vmKeys = ["expected"];
  data.inventory.vms = [resource("expected", { ...healthy, state: "down", failedSince: before })];
  assert.equal(byRule(data, "vm")[0].state, "unavailable");
  data.inventory.vms[0].evidence = { ...healthy, state: "down", failedSince: now - 1000 };
  assert.equal(byRule(data, "vm")[0].state, "unknown");
});
test("terminal webhook failure, recovery and pending backlog do not recursively use the failing destination", () => {
  const data = input("webhook");
  data.webhook.terminalAt = now - 100; data.webhook.outcome = "http_error";
  assert.equal(byRule(data, "webhook")[0].state, "unavailable");
  assert.match(webhookEligibleSql, /message_code<>'integrity_webhook'/);
  data.webhook.deliveredAt = now;
  assert.equal(byRule(data, "webhook")[0].state, "healthy");
  data.webhook.backlogAt = before;
  assert.equal(byRule(data, "webhook")[0].state, "unavailable");
  data.webhook.active = false;
  assert.equal(byRule(data, "webhook")[0].state, "suppressed");
});
