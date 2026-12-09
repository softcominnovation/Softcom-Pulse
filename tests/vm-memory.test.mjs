import test from "node:test";
import assert from "node:assert/strict";
import { linuxMemory } from "../lib/server/zabbix/linux-memory.ts";
import { observationContext } from "../lib/server/zabbix/observations.ts";
import { needsValue, metricRule } from "../lib/server/zabbix/mapping.ts";
import { normalizeInventory } from "../lib/server/zabbix/normalize.ts";
import { numericSeries } from "../lib/server/zabbix/history.ts";
import { memoryHistorySource } from "../lib/server/zabbix/memory-history.ts";
import { sourceKey } from "../lib/server/zabbix/bindings.ts";
import { projectHostMemory, resolveMemory, vmMemoryMetrics } from "../lib/monitoring/vm-memory.ts";
import { resolveCardCpuRam, mergeCardCpuRam } from "../lib/monitoring/card-metrics.ts";
import { hostSchema, vmSchema } from "../lib/monitoring/contracts.ts";
import { hostPresentationSchema } from "../lib/config/resources.ts";
import { evaluateUsage } from "../lib/notifications/usage.ts";
import { zabbixFixture } from "./fixtures/zabbix.mjs";

const now = Date.parse("2026-12-09T16:00:00Z");
let id = 900000;
const item = (key_, value, units = "%", overrides = {}) => ({ itemid: String(++id), hostid: "2", name: key_, key_, type: "0", value_type: "0", units, delay: "1m", status: "0", state: "0", lastclock: String(now / 1000 - 10), lastvalue: String(value), master_itemid: "0", tags: [], preprocessing: [], ...overrides });
const normalize = items => linuxMemory(items, observationContext(items, now));
const reading = (value, basis = "available", quality = "fresh") => ({ value, unit: "percent", quality, memoryBasis: basis, observedAt: new Date(now - 10000).toISOString(), validUntil: null });

test("Linux operational RAM uses availability, retains raw non-free separately and never mixes used bytes", () => {
  const total = 32865064 * 1024, available = 23035088 * 1024;
  const result = normalize([item("vm.memory.size[total]", total, "B"), item("vm.memory.size[available]", available, "B"), item("vm.memory.size[used]", (32865064 - 2009712) * 1024, "B"), item("vm.memory.size[pused]", 93.88496)]);
  assert.ok(Math.abs(result.metrics.memoryUsagePercent.value - 29.9101) < .001);
  assert.equal(result.metrics.memoryUsedBytes.value, total - available);
  assert.equal(result.metrics.memoryNonFreePercent.value, 93.88496);
  assert.equal(result.metrics.memoryNonFreeBytes.memoryBasis, "nonfree");
  assert.equal(result.metrics.memoryUsagePercent.memoryBasis, "available");
  assert.ok(!result.bindings.some(b => ["memoryUsedBytes", "memoryUsagePercent"].includes(b.key)), "two-operand history is not fabricated");
});

test("fresh normalized utilization wins, stale/unsupported/invalid utilization cannot hide valid pavailable", () => {
  for (const key of ["vm.memory.util", "vm.memory.utilization"]) {
    const direct = item(key, 29.9), pa = item("vm.memory.size[pavailable]", 70);
    assert.ok(needsValue(direct));
    assert.equal(normalize([direct, pa]).metrics.memoryUsagePercent.value, 29.9);
    for (const overrides of [{ lastclock: String(now / 1000 - 900) }, { state: "1" }, { status: "1" }, { lastvalue: "101" }, { lastvalue: "-1" }, { lastvalue: "NaN" }, { units: "B" }, { value_type: "4" }]) {
      const result = normalize([{ ...direct, ...overrides }, pa]);
      assert.equal(result.metrics.memoryUsagePercent.value, 30, JSON.stringify(overrides));
      assert.equal(result.metrics.memoryUsagePercent.quality, "fresh");
      assert.equal(result.bindings.find(b => b.key === "memoryUsagePercent").scale, -1);
    }
  }
});

test("zero, invalid operands, unsupported and old observations preserve quality without clamping", () => {
  const t = item("vm.memory.size[total]", 100, "B"), a = item("vm.memory.size[available]", 100, "B");
  assert.equal(normalize([t, a]).metrics.memoryUsagePercent.value, 0);
  for (const value of [0, -1, "NaN"]) assert.equal(normalize([{ ...t, lastvalue: String(value) }, a]).metrics.memoryUsagePercent.value, null);
  for (const value of [-1, 101, "NaN"]) assert.equal(normalize([t, { ...a, lastvalue: String(value) }]).metrics.memoryUsagePercent.value, null);
  assert.equal(normalize([t, { ...a, state: "1" }]).metrics.memoryUsagePercent.quality, "unsupported");
  assert.equal(normalize([t, { ...a, lastclock: String(now / 1000 - 1000) }]).metrics.memoryUsagePercent.quality, "stale");
  assert.equal(normalize([item("vm.memory.size[pavailable]", 101)]).metrics.memoryUsagePercent.value, null);
});

test("non-free and SNMP/custom keys never substitute for Linux availability", () => {
  const custom = item("vm.memory.util[hrStorageUsed.1]", 93);
  assert.equal(metricRule(custom), null);
  const result = normalize([custom, item("vm.memory.size[pused]", 94), item("vm.memory.size[used]", 94, "B"), item("vm.memory.size[total]", 100, "B")]);
  assert.equal(result.metrics.memoryUsagePercent.value, null);
  assert.equal(result.metrics.memoryUsedBytes, undefined);
});

test("derived sample identity follows operands and does not renew throttled clocks", () => {
  const t = item("vm.memory.size[total]", 100, "B", { lastclock: String(now / 1000 - 400), preprocessing: [{ type: "20", params: "1h" }] });
  const a = item("vm.memory.size[available]", 70, "B");
  const first = normalize([t, a]).metrics.memoryUsagePercent;
  assert.equal(first.observedAt, new Date((now / 1000 - 400) * 1000).toISOString());
  assert.equal(first.sampleObservedAt, new Date(now - 10000).toISOString());
  assert.deepEqual(normalize([t, a]).metrics.memoryUsagePercent, first);
});

function inventory() {
  const f = zabbixFixture(now);
  f.items = f.items.filter(i => i.hostid !== "2" || !i.key_.startsWith("vm.memory."));
  f.items.push(item("vm.memory.util", 29.91), item("vm.memory.size[total]", 32865064 * 1024, "B"), item("vm.memory.size[available]", 23035088 * 1024, "B"));
  f.items.push(item("proxmox.qemu.mem[qemu/101]", 94, "B", { hostid: "1", tags: [{ tag: "node", value: "ASGARD" }] }), item("proxmox.qemu.maxmem[qemu/101]", 100, "B", { hostid: "1", tags: [{ tag: "node", value: "ASGARD" }] }));
  return normalizeInventory(f.hosts.slice(0, 2), f.items, "ASGARD", f.scope.scope.vmLinks, now);
}

test("auto selects Agent RAM independently of CPU; explicit hypervisor and legacy payloads remain valid", () => {
  const { hosts } = inventory(), agent = hosts[1], vm = hosts[0].vms.find(v => v.linuxHostKey === agent.hostKey);
  assert.ok(vm);
  const card = resolveCardCpuRam(agent, hosts, "auto");
  assert.equal(card.source, "hypervisor");
  assert.equal(card.metrics.cpuUsagePercent.value, vm.metrics.cpuUsagePercent.value);
  // Use null deadline only to evaluate selection independently of the fixture's wall clock.
  agent.metrics.memoryUsagePercent.validUntil = null;
  assert.equal(resolveCardCpuRam(agent, hosts, "auto").metrics.memoryUsagePercent.value, 29.91);
  assert.equal(resolveCardCpuRam(agent, hosts, "auto").metrics.cpuUsagePercent.value, vm.metrics.cpuUsagePercent.value);
  const projected = projectHostMemory(hosts);
  assert.equal(vmMemoryMetrics(projected[0].vms[0]).memoryUsagePercent.value, 29.91);
  assert.deepEqual(projected[0].vms[0].metrics, vm.metrics);
  assert.equal(vmMemoryMetrics(projectHostMemory(hosts, { [agent.hostKey]: "hypervisor" })[0].vms[0]).memoryUsagePercent.value, vm.metrics.memoryUsagePercent.value);
  assert.ok(hostSchema.safeParse(projected[0]).success);
  assert.ok(vmSchema.safeParse(vm).success);
  assert.equal(hostPresentationSchema.parse({}).metricsSource, "auto");
  assert.equal(hostPresentationSchema.parse({ metricsSource: "hypervisor" }).metricsSource, "hypervisor");
});

test("auto freshness, unavailable RAM, legacy snapshots and ambiguous links cannot leak another source's bytes", () => {
  const guest = { memoryUsagePercent: reading(30), memoryUsedBytes: { ...reading(30), unit: "bytes" } };
  const outside = { memoryUsagePercent: reading(94, "hypervisor"), memoryTotalBytes: { ...reading(100, "hypervisor"), unit: "bytes" } };
  assert.equal(resolveMemory(guest, outside).memoryUsagePercent.value, 30);
  assert.equal(resolveMemory({ memoryUsagePercent: reading(30, "available", "stale") }, outside).memoryUsagePercent.value, 94);
  assert.equal(resolveMemory({ memoryUsagePercent: reading(30, "legacy") }, outside).memoryUsagePercent.value, 94);
  assert.equal(resolveMemory({}, outside, "agent").memoryUsagePercent, undefined);
  assert.equal(mergeCardCpuRam(outside, resolveMemory(guest, outside)).memoryTotalBytes, undefined);
  const { hosts } = inventory(); hosts[0].vms.push({ ...hosts[0].vms[0], vmKey: "ambiguous" });
  assert.equal(vmMemoryMetrics(projectHostMemory(hosts)[0].vms[0]).memoryUsagePercent.memoryBasis, "hypervisor");
});

test("memory history uses Agent bindings, retains CPU and raw hypervisor series with explicit semantics", () => {
  const { hosts, bindings } = inventory(), vm = hosts[0].vms[0];
  hosts[1].metrics.memoryUsagePercent.validUntil = null;
  const target = { type: "vm", hostKey: "ASGARD", reference: vm.vmKey };
  const result = memoryHistorySource(target, hosts, {}, bindings);
  assert.equal(result.bindings.find(b => b.key === "cpuUsagePercent").itemid, bindings[sourceKey("vm", "ASGARD", vm.vmKey)].bindings.find(b => b.key === "cpuUsagePercent").itemid);
  assert.equal(result.bindings.find(b => b.key === "memoryUsagePercent").memoryBasis, "available");
  assert.ok(result.bindings.some(b => b.key === "memoryHypervisorUsedBytes" && b.memoryBasis === "hypervisor"));
  assert.ok(!result.bindings.some(b => b.key === "memoryUsedBytes"), "no ratio against current capacity");
});

test("pavailable history and trends invert min/max as well as values", () => {
  const binding = normalize([item("vm.memory.size[pavailable]", 70)]).bindings[0];
  const start = now / 1000 - 3600;
  const trend = numericSeries(binding, [{ itemid: binding.itemid, clock: String(start), value_avg: "70", value_min: "60", value_max: "80", num: "60" }], start, now / 1000, true);
  const point = trend.points.find(p => p.value !== null);
  assert.equal(point.value, 30); assert.equal(point.min, 20); assert.equal(point.max, 40);
  assert.equal(trend.memoryBasis, "available");
});

test("memory definition migration preserves incidents and waits for distinct new measurements before recovery", () => {
  const old = { rule: "same-rule", active: true, lastToken: "old", validUntil: now + 120000, candidate: null };
  const sample = { metric: "memory", rule: old.rule, definition: "memory-available-v1", token: "new", limit: 90, value: 30, sampleAt: now, validUntil: now + 120000 };
  const baseline = evaluateUsage(old, sample, now);
  assert.equal(baseline.state, "unavailable");
  assert.equal(baseline.checkpoint.candidate, null);
  assert.equal(evaluateUsage(baseline.checkpoint, { ...sample, token: "recomputed" }, now + 1000).checkpoint.candidate, null);
  const next = evaluateUsage(baseline.checkpoint, { ...sample, token: "next", sampleAt: now + 30000 }, now + 30000);
  assert.equal(next.state, "unavailable");
  assert.equal(evaluateUsage(next.checkpoint, { ...sample, token: "later", sampleAt: now + 90000 }, now + 90000).state, "healthy");
});
