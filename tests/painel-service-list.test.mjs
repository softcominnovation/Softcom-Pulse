import assert from "node:assert/strict";
import test from "node:test";
import { panelServiceRows } from "../lib/painel/service-list.ts";

const observedAt = "2026-12-04T12:00:00Z";
const now = Date.parse(observedAt);
const metric = (value, unit = "percent") => ({ value, unit, quality: "fresh", observedAt });
const missing = { text: "—", percent: null };
const unavailable = { disk: missing, cpu: missing, ram: missing };

function resource(id) {
  return {
    id,
    config: {
      resourceType: "host", displayOrder: 0, enabled: true, critical: false, zabbixHostKey: id,
      presentation: { showCpu: true, showMemory: true, showDisk: true, showStatus: true },
    },
    resolved: true,
    resource: { role: "linux", displayName: "Servidor da loja", availability: "reachable", evidence: { observedAt } },
    metrics: { cpuUsagePercent: metric(0), diskUsedBytes: metric(4096, "bytes"), memoryUsagePercent: metric(28.5) },
  };
}
function block(cards, stale = false) {
  return { type: "highlighted_resources", data: { cards }, stale };
}

test("preserva ordem e seleção dos blocos, distinguindo origens e removendo repetições", () => {
  const host = { kind: "resource", item: resource("compartilhado") };
  const probe = { kind: "external_service", item: { id: host.item.id, displayName: "Portal", serviceType: "HTTP", reason: 1 } };
  const signal = { kind: "signal_target", item: { id: "signal", displayName: "Mensageria", enabled: false } };
  const data = { blocks: [block([probe, host]), block([host, signal])], highlightedResources: [resource("fora-da-selecao")] };
  const rows = panelServiceRows(data, false, now);
  assert.deepEqual(rows.map(row => row.key), ["external_service:compartilhado", "resource:compartilhado", "signal_target:signal"]);
  assert.deepEqual(rows[0], { key: "external_service:compartilhado", name: "Portal", type: "HTTP", status: { label: "Lento", tone: "warn" }, ...unavailable });
  assert.deepEqual(rows[1], { key: "resource:compartilhado", name: "Servidor da loja", type: "Host · Agent", status: { label: "Disponível", tone: "good" }, disk: { text: "4 KiB", percent: null }, cpu: { text: "0%", percent: 0 }, ram: { text: "28,5%", percent: 28.5 } });
  assert.deepEqual(rows[2], { key: "signal_target:signal", name: "Mensageria", type: "Signal", status: { label: "Pausado", tone: "unknown" }, ...unavailable });
  assert.deepEqual(panelServiceRows({ ...data, blocks: [block([])] }, false, now), []);
});

test("respeita visibilidade, validade de cada amostra e o frescor específico do bloco", () => {
  const item = resource("api");
  item.config.presentation.showDisk = false;
  item.metrics.cpuUsagePercent.validUntil = "2026-12-04T11:59:59Z";
  item.metrics.memoryUsagePercent.quality = "missing";
  item.metrics.memoryUsedBytes = metric(1024, "bytes");
  const card = { kind: "resource", item };
  const data = { blocks: [block([card])] };
  const [row] = panelServiceRows(data, false, now);
  assert.deepEqual([row.disk, row.cpu, row.ram], [missing, missing, { text: "1 KiB", percent: null }]);
  data.blocks[0].stale = true;
  const [expired] = panelServiceRows(data, false, now);
  assert.deepEqual([expired.cpu, expired.ram, expired.status.label], [missing, missing, "Desatualizado"]);
});

test("leituras de VPS são independentes do Zabbix e exigem monitor ativo com amostra", () => {
  const item = { id: "vps", name: "VPS", enabled: true, monitorConfigured: true, monitorPaused: false, monitorState: "up", checkedAt: observedAt, diskPercent: 0, cpuPercent: 41, memoryPercent: null };
  const metrics = overrides => {
    const [row] = panelServiceRows({ blocks: [block([{ kind: "standalone_vps", item: { ...item, ...overrides } }])] }, true, now);
    return { cpu: row.cpu, ram: row.ram, disk: row.disk };
  };
  assert.deepEqual(metrics({}), { cpu: { text: "41%", percent: 41 }, ram: missing, disk: { text: "0%", percent: 0 } });
  for (const overrides of [{ monitorState: "down" }, { monitorState: "pending" }, { checkedAt: null }, { enabled: false }, { monitorPaused: true }, { monitorConfigured: false }]) {
    assert.deepEqual(metrics(overrides), unavailable);
  }
});

test("bloco legado usa seu filtro de críticos e completa a lista com as origens globais", () => {
  const shown = resource("visivel");
  shown.config.critical = true;
  const probe = { id: "app", displayName: "Portal", paused: true };
  const rows = panelServiceRows({
    blocks: [{ type: "highlighted_resources", options: { criticalOnly: true }, data: [resource("oculto"), shown], stale: false }],
    externalServices: [probe],
  }, false, now);
  assert.deepEqual(rows.map(row => row.key), ["resource:visivel", "external_service:app"]);
});
