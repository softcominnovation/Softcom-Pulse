import "server-only";
import { randomUUID } from "node:crypto";
import { asgardStorageConfigSchema, asgardStorageKey, asgardStorageWriteSchema, defaultAsgardStorage } from "../../config/asgard-storage.ts";
import { hostKeySchema } from "../../config/resources.ts";
import { asgardAgentForVm, asgardPoolName, asgardStorageCapacity, defaultAsgardVolumes, localFilesystem, operationalVm } from "../../monitoring/asgard-storage.ts";
import { getPrisma } from "../prisma.ts";
import { BffError } from "../bff.ts";
import { readInventory } from "../monitoring/inventory.ts";
import { readResult } from "../cache/snapshots.ts";
import { readScopeSettings } from "../zabbix/scope.ts";
import { appendChange, notificationTransaction, readPolicy } from "../notifications/database.ts";
import { defaultNotificationPolicy, notificationDecision, notificationPolicySchema } from "../../notifications/policy.ts";

export async function readAsgardStorageConfig(hostKey: string) {
  const row = await getPrisma().pulseSetting.findUnique({ where: { key: asgardStorageKey(hostKey) } });
  return row ? asgardStorageConfigSchema.parse(row.value) : defaultAsgardStorage();
}

async function context(hostKey: string) {
  hostKeySchema.parse(hostKey);
  const [scope, inventory, config, resource] = await Promise.all([
    readScopeSettings(), readInventory().catch(() => null), readAsgardStorageConfig(hostKey),
    getPrisma().monitoredResourceConfig.findFirst({ where: { resourceType: "host", zabbixHostKey: hostKey } }),
  ]);
  if (scope.asgardHostKey !== hostKey) throw new BffError(404, "host_not_found");
  const hosts = inventory?.hosts ?? [];
  const host = hosts.find(item => item.hostKey === hostKey && item.role === "hypervisor");
  const result = inventory && readResult(null, inventory.batch, inventory.keys);
  const stale = !result || result.stale || result.availability !== "ready";
  return { hosts, host, stale, config, resource, scopeRevision: scope.scope?.revision };
}

export async function readAsgardStorage(hostKey: string) {
  const { hosts, host, stale, config, resource } = await context(hostKey);
  const policyRow = await getPrisma().pulseSetting.findUnique({ where: { key: "notifications" } });
  const policy = policyRow ? notificationPolicySchema.parse(policyRow.value) : defaultNotificationPolicy();
  const notificationEnabled = !!resource && notificationDecision(policy, { targetRef: `resource:${resource.id}`, critical: resource.critical, monitoringEnabled: resource.enabled, eventType: "usage", severity: "warning" }).enabled;
  return {
    config, resourceId: resource?.id ?? null, stale, notificationEnabled, lookupComplete: host?.asgardAgentStorageSources !== undefined,
    eligible: !!host?.storages.some(storage => storage.name === asgardPoolName),
    vms: (host?.vms ?? []).filter(operationalVm).map(vm => {
      const agent = asgardAgentForVm(host!, hosts, vm);
      return { vmKey: vm.vmKey, vmId: vm.vmId, name: vm.name, linked: !!agent, matchedByName: !!agent && !vm.linuxHostKey, defaultKeys: agent ? defaultAsgardVolumes(agent).map(volume => volume.key) : [],
        filesystems: (agent?.filesystems ?? []).filter(localFilesystem).map(volume => ({ key: volume.key, name: volume.name })) };
    }),
  };
}

export async function saveAsgardStorage(hostKey: string, body: unknown) {
  const { expectedRevision, settings } = asgardStorageWriteSchema.parse(body);
  const { host, stale, hosts, config, scopeRevision } = await context(hostKey);
  const selectionChanged = JSON.stringify({ ...settings, warningPercent: null }) !== JSON.stringify({ ...config.settings, warningPercent: null });
  const enabling = config.settings.warningPercent === null && settings.warningPercent !== null;
  const trackedVolumes = host && !stale && (selectionChanged || enabling || !config.revision || host.asgardAgentStorageSources !== undefined) ? host.vms.filter(operationalVm).filter(vm => !settings.excludedVmKeys.includes(vm.vmKey) && !settings.volumes.some(selection => selection.vmKey === vm.vmKey)).flatMap(vm => {
    const agent = asgardAgentForVm(host, hosts, vm);
    return agent ? [{ vmKey: vm.vmKey, filesystemKeys: defaultAsgardVolumes(agent).map(volume => volume.key).sort() }] : [];
  }).sort((a, b) => a.vmKey.localeCompare(b.vmKey)) : config.trackedVolumes;
  const trackedChanged = JSON.stringify(trackedVolumes) !== JSON.stringify(config.trackedVolumes);
  if (selectionChanged || enabling || trackedChanged) {
    if (!host || stale || !host.storages.some(storage => storage.name === asgardPoolName)) throw new BffError(409, "asgard_storage_unavailable");
    const vms = new Map(host.vms.filter(operationalVm).map(vm => [vm.vmKey, vm]));
    if (settings.excludedVmKeys.some(key => !vms.has(key) && !config.settings.excludedVmKeys.includes(key))) throw new BffError(409, "asgard_storage_context_changed");
    for (const selection of settings.volumes) {
      const vm = vms.get(selection.vmKey), agent = vm ? asgardAgentForVm(host, hosts, vm) : undefined;
      const previous = config.settings.volumes.find(item => item.vmKey === selection.vmKey);
      if (JSON.stringify(previous) !== JSON.stringify(selection) && (!agent || !selection.filesystemKeys.length || selection.filesystemKeys.some(key => !agent.filesystems.some(volume => volume.key === key && localFilesystem(volume))))) throw new BffError(409, "asgard_storage_context_changed");
    }
    if (settings.warningPercent !== null && !asgardStorageCapacity(host, hosts, settings, Date.now(), trackedVolumes).effective.complete) throw new BffError(409, "asgard_storage_incomplete");
  }
  await notificationTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(734021003::bigint)");
    await readPolicy(client, true);
    const monitored = (await client.query("SELECT value FROM pulse_settings WHERE key='monitoringScope' FOR SHARE")).rows[0]?.value;
    if ((selectionChanged || enabling || trackedChanged) && monitored?.revision !== scopeRevision) throw new BffError(409, "asgard_storage_context_changed");
    const scope = (await client.query("SELECT value FROM pulse_settings WHERE key='asgardHostKey' FOR SHARE")).rows[0]?.value;
    if (scope !== hostKey) throw new BffError(409, "asgard_storage_context_changed");
    let target = (await client.query<{ id: string }>("SELECT id FROM monitored_resource_config WHERE resource_type='host' AND zabbix_host_key=$1 FOR UPDATE", [hostKey])).rows[0];
    const key = asgardStorageKey(hostKey);
    const row = (await client.query("SELECT value FROM pulse_settings WHERE key=$1 FOR UPDATE", [key])).rows[0];
    const current = row ? asgardStorageConfigSchema.parse(row.value) : defaultAsgardStorage();
    if (current.revision !== expectedRevision) throw new BffError(409, "revision_conflict");
    if (JSON.stringify(current.settings) === JSON.stringify(settings) && JSON.stringify(current.trackedVolumes) === JSON.stringify(trackedVolumes) && target) return;
    if (!target) {
      target = { id: randomUUID() };
      await client.query("INSERT INTO monitored_resource_config(id,resource_type,zabbix_host_key,display_name) VALUES($1,'host',$2,$2)", [target.id, hostKey]);
    }
    const next = asgardStorageConfigSchema.parse({ revision: current.revision + 1, settings, trackedVolumes });
    await client.query("INSERT INTO pulse_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=clock_timestamp()", [key, JSON.stringify(next)]);
    const ref = `resource:${target.id}`;
    await client.query("DELETE FROM notification_target_state WHERE target_ref=$1 AND condition_key='metric:asgard-effective-disk'", [ref]);
    const cancelled = await client.query<{ id: string }>("UPDATE notification_incident SET status='cancelled',closed_at=clock_timestamp(),changed_at=clock_timestamp(),message_code='monitor_changed' WHERE target_ref=$1 AND condition_key='metric:asgard-effective-disk' AND status='active' RETURNING id", [ref]);
    const revision = await appendChange(client, "policy_changed", { targetRef: ref }, true);
    if (cancelled.rows.length) await client.query("UPDATE notification_incident SET revision=$1 WHERE id=ANY($2::uuid[])", [revision, cancelled.rows.map(item => item.id)]);
  });
  return readAsgardStorage(hostKey);
}
