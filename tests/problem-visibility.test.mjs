import test from "node:test";
import assert from "node:assert/strict";
import { withProblemOrigins, problemDetailRows } from "../lib/monitoring/problems.ts";
import { selectProblems } from "../lib/dashboard/block-options.ts";
import { effectiveOptions } from "../lib/config/presentation.ts";
import { renderCompatibleContent } from "../lib/server/monitor-compat/render.ts";
import { monitorFixture } from "./fixtures/monitor-compat.mjs";
import { problemSchema } from "../lib/monitoring/contracts.ts";

const problem = { id: "event-1", description: "Container unhealthy", resource: { type: "docker_container", hostKey: "agent-1", reference: "container-1" }, severity: 4, visualState: "critical", startedAt: "2026-12-04T12:00:00Z", origin: { eventId: "42", triggerId: "30" } };
test("problem context resolves exact VM/container identities and refuses ambiguous VM links", () => {
  const vm = { vmKey: "vm-1", vmId: "103", parentHostKey: "asgard", name: "technical", displayName: "VM Operação", linuxHostKey: "agent-1" };
  const hosts = [{ hostKey: "asgard", name: "Hypervisor", vms: [vm] }, { hostKey: "agent-1", name: "Agent", vms: [] }];
  const container = { reference: "container-1", hostKey: "agent-1", name: "sla-assistente", status: "paused", health: "unhealthy", evidence: { observedAt: problem.startedAt }, healthObservedAt: problem.startedAt };
  const [result] = withProblemOrigins([problem], hosts, [container, { ...container, hostKey: "other", name: "Wrong" }]);
  assert.equal(result.origin.vmName, "VM Operação"); assert.equal(result.origin.containerStatus, "paused");
  assert.equal(result.origin.containerName, "sla-assistente"); assert.equal(result.origin.eventId, "42");
  assert.equal(problemSchema.parse(result).origin.hypervisorName, "Hypervisor");
  assert.ok(problemDetailRows(result).some(([key, value]) => key === "Estado do container" && value === "Pausado"));
  hosts[0].vms.push({ ...vm, vmKey: "vm-2" });
  assert.equal(withProblemOrigins([problem], hosts, [container])[0].origin.vmName, undefined);
  assert.equal(withProblemOrigins([{ ...problem, resource: { type: "vm", hostKey: "asgard", reference: "vm-1" } }], hosts, [])[0].origin.vmName, "VM Operação");
});

test("dashboard selection hides only marked occurrences without mutating the services list", () => {
  const items = [{ ...problem, hiddenFromDashboard: true }, { ...problem, id: "event-2" }];
  assert.deepEqual(selectProblems(items, effectiveOptions({ type: "problems" })).map(item => item.id), ["event-2"]);
  assert.equal(items.length, 2); assert.equal(items[0].hiddenFromDashboard, true);
});

test("classic problem labels preserve markup, escape context and use the existing read-only modal", () => {
  const model = monitorFixture(), block = model.overview.data.blocks.find(item => item.type === "storage_summary");
  block.type = "problems";
  const config = model.screen.blocks.find(item => item.id === block.blockId);
  config.type = "problems"; config.options = effectiveOptions({ type: "problems" });
  block.data = [{ ...problem, description: '<script>alert("source")</script>', origin: { ...problem.origin, vmName: "VM <teste>" } }, { ...problem, id: "ignored", description: "HIDDEN PROBLEM", hiddenFromDashboard: true }];
  const html = renderCompatibleContent(model);
  assert.match(html, /class="problem-label" data-open-detail="compat-problem-/);
  assert.match(html, /data-detail-title="Detalhes do problema"/);
  assert.match(html, /VM &lt;teste&gt;/); assert.match(html, /Evento no Zabbix/);
  assert.doesNotMatch(html, /<script>alert|HIDDEN PROBLEM|type="checkbox"/);
});
