import { z } from "zod";

const keys = z.array(z.string().min(1).max(256)).max(500).refine(values => new Set(values).size === values.length).transform(values => [...values].sort());
const volumeSelections = z.array(z.strictObject({ vmKey: z.string().min(1).max(256), filesystemKeys: keys })).max(500)
  .refine(values => new Set(values.map(value => value.vmKey)).size === values.length).transform(values => [...values].sort((a, b) => a.vmKey.localeCompare(b.vmKey)));
export const asgardStorageSettingsSchema = z.strictObject({
  poolConfirmed: z.boolean().default(false),
  excludedVmKeys: keys.default([]),
  volumes: volumeSelections.default([]),
  warningPercent: z.number().int().min(1).max(100).nullable().default(null),
});
export const asgardStorageConfigSchema = z.strictObject({ revision: z.number().int().nonnegative(), settings: asgardStorageSettingsSchema, trackedVolumes: volumeSelections.default([]) });
export const asgardStorageWriteSchema = z.strictObject({ expectedRevision: z.number().int().nonnegative(), settings: asgardStorageSettingsSchema });
export type AsgardStorageSettings = z.infer<typeof asgardStorageSettingsSchema>;
export type AsgardStorageConfig = z.infer<typeof asgardStorageConfigSchema>;
export const defaultAsgardStorage = (): AsgardStorageConfig => asgardStorageConfigSchema.parse({ revision: 0, settings: {} });
export const asgardStorageKey = (hostKey: string) => `asgardStorage:${hostKey}`;
