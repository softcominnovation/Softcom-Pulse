import "server-only";
import type { PoolClient } from "pg";
import type { AvailabilityCardKind } from "../../config/availability-card-refs.ts";
import { notificationTransaction } from "./database.ts";

export type NotificationTarget = {
  ref: string; id: string; kind: AvailabilityCardKind | "integrity"; label: string; critical: boolean; enabled: boolean;
  epoch: string; identity: Record<string, unknown>;
};
const targetSql = `SELECT t.*,s.epoch FROM (
  SELECT 'resource:'||id AS ref,id,'resource' AS kind,COALESCE(display_name,'Recurso monitorado') AS label,critical,enabled,
    jsonb_build_object('hostKey',zabbix_host_key,'resourceType',resource_type,'selectorType',selector_type,'selectorValue',selector_value,'agentMonitoring',agent_monitoring,'asgardStorage',CASE WHEN resource_type='host' THEN (SELECT value FROM pulse_settings WHERE key='asgardStorage:'||zabbix_host_key) END) AS identity FROM monitored_resource_config
  UNION ALL SELECT 'external_service:'||id,id,'external_service',display_name,critical,enabled,'{}'::jsonb FROM external_service
  UNION ALL SELECT 'standalone_vps:'||id,id,'standalone_vps',name,critical,enabled AND NOT monitor_paused AND base_url IS NOT NULL,'{}'::jsonb FROM standalone_vps
  UNION ALL SELECT 'signal_target:'||id,id,'signal_target',display_name,critical,enabled,'{}'::jsonb FROM signal_target
  UNION ALL SELECT 'signal_service:'||s.id,s.id,'signal_service',s.display_name,s.critical,s.enabled AND p.enabled,jsonb_build_object('targetId',s.target_id,'servicePrefix',s.service_prefix) FROM signal_service s JOIN signal_target p ON p.id=s.target_id
  UNION ALL SELECT 'storage:'||id,id,'storage',COALESCE(display_name,original_name),critical,true,jsonb_build_object('hostId',zabbix_host_id,'storageKey',storage_key,'diskWarningPercent',disk_warning_percent,'filesystemKeys',filesystem_keys,'independentVolumesConfirmed',independent_volumes_confirmed) FROM storage_config
  UNION ALL SELECT 'integrity:'||(j->>'id'),(j->>'id')::uuid,'integrity',j->>'label',true,(j->>'enabled')::boolean,j->'identity' FROM jsonb_array_elements(COALESCE((SELECT value FROM pulse_settings WHERE key='monitoringHealthTargets'),'[]'::jsonb)) j
) t JOIN notification_target_state s ON s.target_ref=t.ref AND s.condition_key='$lifecycle'`;
export async function notificationTargets(client?: PoolClient, ref?: string): Promise<NotificationTarget[]> {
  if (!client) return notificationTransaction(tx => notificationTargets(tx, ref), true);
  return (await client.query<NotificationTarget>(targetSql + (ref ? " WHERE t.ref=$1" : "") + " ORDER BY t.ref", ref ? [ref] : [])).rows;
}
const tables: Record<AvailabilityCardKind, string> = {
  resource: "monitored_resource_config", external_service: "external_service", standalone_vps: "standalone_vps", signal_target: "signal_target", signal_service: "signal_service", storage: "storage_config",
};
export async function lockTarget(client: PoolClient, target: NotificationTarget) {
  // Table identifiers come only from this allowlist; all caller data is parameterized.
  if (target.kind === "signal_service") {
    await client.query("SELECT id FROM signal_target WHERE id=$1 FOR SHARE", [target.identity.targetId]);
  }
  if (target.kind === "integrity") await client.query("SELECT key FROM pulse_settings WHERE key='monitoringHealthTargets' FOR SHARE");
  else await client.query(`SELECT id FROM ${tables[target.kind]} WHERE id=$1 FOR SHARE`, [target.id]);
  const current = (await notificationTargets(client, target.ref))[0];
  return current?.epoch === target.epoch ? current : null;
}
