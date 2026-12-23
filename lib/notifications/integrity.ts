import { z } from "zod";

export const integrityRules = {
  asgard: "ASGARD sem métricas atuais",
  zabbix: "Falha na comunicação com o Zabbix",
  collection: "Zabbix sem atualização das métricas",
  proxy: "Proxy Zabbix sem comunicação",
  storage: "Storage sem métricas atuais",
  vm: "VM crítica sem métricas ou indisponível",
  group: "VMs indisponíveis simultaneamente",
  worker: "Processos de monitoramento do Pulse",
  webhook: "Falhas no envio externo de notificações",
} as const;
export type IntegrityRule = keyof typeof integrityRules;
export const integrityRuleKeys = Object.keys(integrityRules) as IntegrityRule[];
export const integrityWorkers = ["collector", "probe", "vps", "signal", "dispatcher"] as const;
export type IntegrityWorker = typeof integrityWorkers[number];
export const integrityWorkerLabels: Record<IntegrityWorker, string> = {
  collector: "Collector Zabbix", probe: "Monitor de aplicações", vps: "Monitor de VPS", signal: "Monitor do Signal", dispatcher: "Entrega de webhooks",
};
const ruleSchema = z.strictObject({ enabled: z.boolean(), toleranceSeconds: z.number().int().min(60).max(3600) });
const rulesSchema = z.strictObject({ asgard: ruleSchema, zabbix: ruleSchema, collection: ruleSchema, proxy: ruleSchema, storage: ruleSchema, vm: ruleSchema, group: ruleSchema, worker: ruleSchema, webhook: ruleSchema });
export const integritySettingsSchema = z.strictObject({
  rules: rulesSchema,
  vmKeys: z.array(z.string().min(1).max(256)).max(200).refine(items => new Set(items).size === items.length),
  workers: z.array(z.enum(integrityWorkers)).max(5).refine(items => new Set(items).size === items.length),
  groupMinimum: z.number().int().min(2).max(200),
});
export type IntegritySettings = z.infer<typeof integritySettingsSchema>;
export const integrityConfigSchema = z.strictObject({ revision: z.number().int().nonnegative(), settings: integritySettingsSchema,
  since: z.partialRecord(z.enum(integrityRuleKeys as [IntegrityRule, ...IntegrityRule[]]), z.number().int().nonnegative()),
  vmNames: z.record(z.string().min(1).max(256), z.string().max(120)).default({}) });
export type IntegrityConfig = z.infer<typeof integrityConfigSchema>;
export const integrityWriteSchema = z.strictObject({ expectedRevision: z.number().int().nonnegative(), settings: integritySettingsSchema });
export function defaultIntegrityConfig(): IntegrityConfig {
  return integrityConfigSchema.parse({ revision: 0, settings: { rules: Object.fromEntries(integrityRuleKeys.map(key => [key, { enabled: false, toleranceSeconds: 300 }])), vmKeys: [], workers: integrityWorkers, groupMinimum: 2 }, since: {} });
}
export const integritySettingKey = "monitoringHealth";
export const integrityTargetsKey = "monitoringHealthTargets";
export const integrityInventoryKey = "monitoringHealthInventory";
// Stable visual anchor for ASGARD installations without a configured resource UUID.
export const integrityAsgardId = "c56cc926-dfb4-4cfd-855d-2a2ba27fcb9a";
export const integrityAsgardRef = `integrity:${integrityAsgardId}`;
export const integrityWorkerKey = (worker: IntegrityWorker) => `monitoringHealthWorker:${worker}`;
export const integrityMessageCodes = {
  asgard: "integrity_asgard", zabbix: "integrity_zabbix", collection: "integrity_collection", proxy: "integrity_proxy", storage: "integrity_storage", vm: "integrity_vm", group: "integrity_group", worker: "integrity_worker", webhook: "integrity_webhook",
} as const;
