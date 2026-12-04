import assert from "node:assert/strict";
import test from "node:test";
import { effectiveOptions } from "../lib/config/presentation.ts";
import { buildDemoOverview } from "../lib/server/monitoring/demo-data.ts";
import { overviewBlocks } from "../lib/server/monitoring/overview-blocks.ts";

test("tablet preserves custom availability and supplies only missing visible blocks", () => {
  const custom = {
    type: "highlighted_resources", id: "custom-list", width: "full", enabled: true,
    options: effectiveOptions({ type: "highlighted_resources", options: { selection: "custom", cards: [] } }),
  };
  const hidden = { type: "signal_flow", id: "hidden-flow", width: "wide", enabled: false };
  const saved = [custom, hidden];
  const visible = overviewBlocks(saved, "painel");
  assert.deepEqual(visible.slice(0, 1), [custom]);
  assert.equal(visible.length, 2);
  assert.deepEqual(visible[1].options, effectiveOptions({ type: "signal_flow" }));
  assert.equal(visible[1].type, "signal_flow");
  assert.notEqual(visible[1].id, hidden.id);
  assert.deepEqual(overviewBlocks(visible, "painel"), visible);
  assert.deepEqual(overviewBlocks(saved), [custom]);
  assert.equal(saved.length, 2);
  assert.equal(hidden.enabled, false);
  assert.deepEqual(overviewBlocks([], "painel").map(block => block.type), ["highlighted_resources", "signal_flow"]);
});

test("the tablet demo uses production card ordering and includes the full Signal flow", () => {
  const dashboard = buildDemoOverview().data;
  const painel = buildDemoOverview(dashboard.screenId, "painel").data;
  assert.equal(dashboard.blocks.some(block => block.type === "signal_flow"), false);
  assert.deepEqual(painel.blocks.slice(0, dashboard.blocks.length).map(block => block.blockId), dashboard.blocks.map(block => block.blockId));
  const cards = painel.blocks.find(block => block.type === "highlighted_resources").data.cards;
  assert.deepEqual([...new Set(cards.map(card => card.kind))], ["resource", "external_service", "standalone_vps", "signal_target"]);
  const target = painel.blocks.find(block => block.type === "signal_flow").data.target;
  assert.ok(target.checkedAt);
  assert.equal(typeof target.checks.knowledgeIndex.jobsQueued, "number");
  assert.equal(typeof target.outboxPending, "number");
});
