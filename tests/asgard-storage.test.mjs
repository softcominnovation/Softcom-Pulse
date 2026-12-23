import test from "node:test";
import assert from "node:assert/strict";
import { asgardStorageCapacity, asgardCompactStorage } from "../lib/monitoring/asgard-storage.ts";
import { asgardStorageConfigSchema, asgardStorageSettingsSchema } from "../lib/config/asgard-storage.ts";
import { vmDiskInventory, vmDiskConfigItem } from "../lib/server/zabbix/asgard-disks.ts";
import { observationContext } from "../lib/server/zabbix/observations.ts";
import { collectSnapshots } from "../lib/server/zabbix/collect.ts";
import { zabbixFixture } from "./fixtures/zabbix.mjs";
import { asgardStorageObservation } from "../lib/server/notifications/asgard-storage-usage.ts";
import { evaluateUsage } from "../lib/notifications/usage.ts";
import { notificationText } from "../lib/notifications/contracts.ts";
import { snapshotKeys } from "../lib/server/cache/snapshots.ts";
import { collectAsgardAgentStorage } from "../lib/server/zabbix/asgard-agent-storage.ts";

const now = Date.now(), GiB = 2 ** 30;
const metric = (value, at = now - 60000, unit = "bytes") => ({ value, unit, quality: "fresh", observedAt: new Date(at).toISOString(), validUntil: new Date(at + 600000).toISOString() });
const fs = (key, name, used, total, type = "ext4") => ({ key, name, filesystemType: type, metrics: { diskUsedBytes: metric(used), diskTotalBytes: metric(total) } });
const disk = (pool, volume, bytes) => ({ pool, volume: `${pool}:${volume}`, bytes });
const vm = (index, disks, linked = true) => ({ vmKey: `vm-${index}`, vmId: String(index), name: `VM ${index}`, linuxHostKey: linked ? `linux-${index}` : null, state: index === 2 ? "stopped" : "running", metrics: { diskTotalBytes: metric(120 * GiB) }, ...(disks ? { diskInventory: { disks, complete: true, evidence: metric(disks.length, now - 60000, "count") } } : {}) });
function fixture() {
  const first = vm(1, [disk("local-lvm", "vm-1-disk-0", 1500 * GiB), disk("local-lvm", "vm-1-disk-1", 500 * GiB)]);
  const second = vm(2, [disk("local-lvm", "vm-2-disk-0", 1200 * GiB), disk("other", "vm-2-disk-1", 100 * GiB)], false);
  const host = { hostKey: "ASGARD", role: "hypervisor", storages: [{ key: "pool", name: "local-lvm", metrics: { diskTotalBytes: metric(2528.24 * GiB), diskUsagePercent: metric(95.13, now - 60000, "percent") } }], vms: [first, second] };
  const agent = { role: "linux", hostKey: "linux-1", filesystems: [fs("root", "/", 1220.45 * GiB, 1500 * GiB), fs("boot", "/boot", .11 * GiB, GiB), fs("remote", "/mnt/remote", 1000 * GiB, 2000 * GiB, "nfs"), fs("overlay", "/var/lib/docker/overlay2/a/merged", 1220.45 * GiB, 1500 * GiB, "overlay")] };
  const settings = asgardStorageSettingsSchema.parse({ poolConfirmed: true, excludedVmKeys: [second.vmKey], warningPercent: 70 });
  return { host, agent, settings };
}

test("ASGARD distinguishes internal used bytes, physical allocation and all attached virtual disks", () => {
  const { host, agent, settings } = fixture();
  const { effective, provisioned } = asgardStorageCapacity(host, [host, agent], settings, now);
  assert.equal(effective.usagePercent.value.toFixed(2), "48.28");
  assert.equal(effective.complete, true);
  assert.equal(effective.excluded, 1);
  assert.equal(host.storages[0].metrics.diskUsagePercent.value, 95.13);
  assert.equal(provisioned.usagePercent.value.toFixed(2), "126.57");
  assert.equal(provisioned.complete, true);
  assert.equal(provisioned.included, 2, "the stopped and excluded VM counts towards provisioning");
  assert.equal(provisioned.usedBytes.value, 3200 * GiB);
  host.asgardEffectiveStorage = effective;
  assert.equal(asgardCompactStorage(host, host.storages[0], false, now).metric, effective.usagePercent);
});

test("unknown topology, missing or duplicated filesystems and expired operands cannot confirm coverage", () => {
  const { host, agent, settings } = fixture();
  for (const change of [f => f.agent.filesystems.splice(0, 1), f => f.agent.filesystems[0].metrics.diskUsedBytes.quality = "stale", f => f.agent.filesystems[0].metrics.diskUsedBytes.value = null, f => f.host.storages[0].metrics.diskTotalBytes.value = 0, f => f.agent.filesystems.push({ ...f.agent.filesystems[0], key: "duplicate", name: "/boot/efi" }), f => f.agent.filesystems.push(fs("data", "/data", GiB, 2 * GiB))]) {
    const f = fixture(); change(f);
    assert.equal(asgardStorageCapacity(f.host, [f.agent], f.settings, now).effective.complete, false);
  }
  delete host.vms[0].diskInventory;
  assert.equal(asgardStorageCapacity(host, [agent], { ...settings, poolConfirmed: false }, now).effective.complete, false);
  const estimated = asgardStorageCapacity(host, [agent], settings, now);
  assert.equal(estimated.provisioned.complete, false);
  assert.equal(estimated.provisioned.estimated, true);
  host.vms.push(vm(3, null));
  const newAgent = { role: "linux", hostKey: "linux-3", filesystems: [fs("new-root", "/", GiB, 2 * GiB)] };
  assert.equal(asgardStorageCapacity(host, [agent, newAgent], settings, now, [{ vmKey: "vm-1", filesystemKeys: ["root", "boot"] }]).effective.complete, false);
  assert.equal(asgardStorageCapacity(host, [agent, newAgent], settings, now, [{ vmKey: "vm-1", filesystemKeys: ["root", "boot"] }, { vmKey: "vm-3", filesystemKeys: ["new-root"] }]).effective.complete, true);
  host.vms.pop();
  agent.filesystems.splice(1, 1);
  assert.equal(asgardStorageCapacity(host, [agent], settings, now, [{ vmKey: "vm-1", filesystemKeys: ["root", "boot"] }]).effective.complete, false);
  host.vms.shift();
  assert.equal(asgardStorageCapacity(host, [agent], settings, now, [{ vmKey: "vm-1", filesystemKeys: ["root", "boot"] }]).effective.missing, 1);
});

test("Proxmox configuration inventory selects real attached disks and proves per-pool capacity", () => {
  const item = { itemid: "1", hostid: "asgard", key_: "proxmox.qemu.config[qemu/101]", type: "19", value_type: "4", status: "0", state: "0", delay: "5m", master_itemid: "0", preprocessing: [], lastclock: String(Math.floor(now / 1000) - 60), lastvalue: JSON.stringify({ data: { name: "vm-test", scsi0: "local-lvm:vm-101-disk-0,size=80G", virtio1: "local-lvm:vm-101-disk-1,size=100G", sata0: "other:vm-101-disk-2,size=1T", ide2: "local:iso/test.iso,media=cdrom,size=4G", unused0: "local-lvm:vm-101-old,size=20T", efidisk0: "local-lvm:vm-101-efi,size=4M" } }) };
  assert.equal(vmDiskConfigItem(item), true);
  const inventory = vmDiskInventory(item, observationContext([item], now));
  assert.equal(inventory.complete, true);
  assert.equal(inventory.disks.filter(d => d.pool === "local-lvm").reduce((sum, d) => sum + d.bytes, 0), 180 * GiB + 4 * 2 ** 20);
  assert.equal(inventory.disks.length, 4);
  item.lastvalue = JSON.stringify({ data: { name: "test", scsi0: "local-lvm:vm-101-disk-0" } });
  assert.equal(vmDiskInventory(item, observationContext([item], now)).complete, false);
  item.state = "1";
  assert.equal(vmDiskInventory(item, observationContext([item], now)), undefined);
});

test("collector publishes optional aggregated ASGARD fields and never fetches unneeded raw status masters", async () => {
  const f = zabbixFixture(now);
  const local = f.items.find(item => item.key_ === "proxmox.node.disk[ASGARD,local]");
  const total = f.items.find(item => item.key_ === "proxmox.node.maxdisk[ASGARD,local]");
  local.key_ = "proxmox.node.disk[ASGARD,local-lvm]"; total.key_ = "proxmox.node.maxdisk[ASGARD,local-lvm]";
  const state = f.items.find(item => item.key_ === "proxmox.qemu.vmstatus[qemu/101]");
  const cfg = { ...state, itemid: "9991", key_: "proxmox.qemu.config[qemu/101]", value_type: "4", type: "19", delay: "5m", lastvalue: JSON.stringify({ data: { name: "vm-a", scsi0: "local-lvm:vm-a,size=80G" } }) };
  f.items.push(cfg);
  const result = await collectSnapshots({ rpc: f.rpc, scope: f.scope, configs: [], now });
  const host = result.entries["pulse:inventory:hosts"][0];
  assert.equal(host.vms[0].diskInventory.disks[0].bytes, 80 * GiB);
  assert.equal(host.asgardProvisionedStorage.complete, false);
  assert.equal(host.asgardProvisionedStorage.usedBytes.value, 80 * GiB);
  assert.equal(result.entries[snapshotKeys.overview].asgardSummary.host.asgardProvisionedStorage.usedBytes.value, 80 * GiB);
  assert.equal(f.calls.filter(call => call.method === "item.get").length, 2);
});

test("Agents outside the operational scope use only filesystem items and require explicit confirmation", async () => {
  const f = zabbixFixture(now), external = f.hosts[1];
  const source = f.items.find(item => item.key_ === "vfs.fs.dependent.size[/,pused]");
  f.items.push({ ...source, itemid: "9001", key_: "vfs.fs.dependent.size[/,used]", units: "B", lastvalue: "80", value_type: "3" }, { ...source, itemid: "9002", key_: "vfs.fs.dependent.size[/,total]", units: "B", lastvalue: "100", value_type: "3" });
  const { host } = fixture(); host.vms = [vm(1, null, false)]; host.vms[0].name = external.host;
  host.asgardAgentStorageSources = await collectAsgardAgentStorage(f.rpc, host, [], [], now, AbortSignal.timeout(5000));
  assert.equal(host.asgardAgentStorageSources.length, 1);
  assert.equal(host.asgardAgentStorageSources[0].hostKey, external.host);
  assert.ok(host.asgardAgentStorageSources[0].filesystems.every(fs => Object.keys(fs.metrics).every(key => key.startsWith("disk"))));
  assert.equal(f.calls.filter(call => call.method === "item.get" && call.params.hostids).length, 1);
  const query = f.calls.find(call => call.method === "item.get");
  assert.deepEqual(query.params.search.key_, ["vfs.fs.dependent.size[", "vfs.fs.size["]);
  assert.equal(asgardStorageCapacity(host, [], asgardStorageSettingsSchema.parse({}), now).effective.complete, false);
  host.vms.push({ ...host.vms[0], vmKey: "second" });
  assert.deepEqual(await collectAsgardAgentStorage(f.rpc, host, [], [], now, AbortSignal.timeout(5000)), []);
});

test("ASGARD usage alert has a single independent rule, rejects stale configurations and recovers below 65%", () => {
  const { host, agent, settings } = fixture();
  assert.equal(asgardStorageSettingsSchema.parse({}).warningPercent, null);
  assert.equal(asgardStorageSettingsSchema.safeParse({ warningPercent: 101 }).success, false);
  const config = asgardStorageConfigSchema.parse({ revision: 1, settings });
  const target = { kind: "resource", ref: "resource:id", epoch: "epoch", identity: { hostKey: host.hostKey, resourceType: "host", asgardStorage: config } };
  function sample(percent, at, valid = true) {
    host.asgardEffectiveStorage = { ...asgardStorageCapacity(host, [agent], settings, now).effective, complete: valid, usagePercent: metric(percent, at, "percent") };
    return asgardStorageObservation(host, config, target, at, 1);
  }
  const first = sample(70, now - 120000), repeated = sample(70, now - 120000), high = sample(71, now - 90000);
  assert.equal(first.key, "metric:asgard-effective-disk");
  assert.equal(first.observation.severity, "warning");
  assert.match(notificationText(first), /ASGARD · uso efetivo das VMs em 70%/);
  let evaluated = evaluateUsage(undefined, first.usage, now - 120000);
  evaluated = evaluateUsage(evaluated.checkpoint, repeated.usage, now - 90000);
  assert.equal(evaluated.state, "unknown");
  evaluated = evaluateUsage(evaluated.checkpoint, high.usage, now - 90000);
  assert.equal(evaluated.state, "unavailable");
  evaluated = evaluateUsage(evaluated.checkpoint, sample(20, now - 80000, false).usage, now - 80000);
  assert.equal(evaluated.checkpoint.active, true);
  evaluated = evaluateUsage(evaluated.checkpoint, sample(64, now - 60000).usage, now - 60000);
  assert.equal(evaluated.state, "unavailable");
  evaluated = evaluateUsage(evaluated.checkpoint, sample(64, now - 30000).usage, now - 30000);
  assert.equal(evaluated.state, "healthy");
  assert.equal(asgardStorageObservation(host, { ...config, revision: 2 }, target, now, 1), null);
});
