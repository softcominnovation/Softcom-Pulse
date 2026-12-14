import "server-only";
import { z } from "zod";
import { BffError } from "../bff.ts";
import { itemSchema, type Rpc } from "./types.ts";

const batchSize = 2000;
// Match the RPC client's concurrency cap so a large inventory does not fill its queue.
const parallelBatches = 3;
const metadataOutput = ["itemid", "hostid", "name", "key_", "type", "value_type", "units", "delay", "status", "state", "lastclock", "master_itemid"];
const metadataParams = {
  output: metadataOutput, selectTags: ["tag", "value"], selectPreprocessing: ["type", "params"],
  selectValueMap: "extend", selectItemDiscovery: ["status"],
};
const itemIdSchema = z.object({ itemid: z.string() });
const itemValueSchema = itemIdSchema.extend({ lastvalue: z.string(), lastclock: z.string(), state: z.string() });

async function readBatches<T extends { itemid: string }>(
  rpc: Rpc, itemids: string[], params: Record<string, unknown>, schema: z.ZodType<T>, signal?: AbortSignal,
) {
  const result: T[] = [];
  for (let start = 0; start < itemids.length; start += batchSize * parallelBatches) {
    const pending: Promise<T[]>[] = [];
    for (let offset = start; offset < Math.min(itemids.length, start + batchSize * parallelBatches); offset += batchSize) {
      const ids = itemids.slice(offset, offset + batchSize);
      pending.push(rpc("item.get", { ...params, itemids: ids, limit: ids.length + 1 }, signal).then(raw => {
        const rows = z.array(schema).parse(raw);
        const remaining = new Set(ids);
        if (rows.length !== ids.length || !rows.every(row => remaining.delete(row.itemid))) {
          throw new BffError(503, "zabbix_cycle_incomplete");
        }
        return rows;
      }));
    }
    for (const batch of await Promise.allSettled(pending)) {
      if (batch.status === "rejected") throw batch.reason;
      result.push(...batch.value);
    }
  }
  return result;
}

export async function readItemMetadata(rpc: Rpc, hostids: string[], signal?: AbortSignal) {
  const first = z.array(itemSchema).parse(await rpc("item.get", { ...metadataParams, hostids, limit: batchSize + 1 }, signal));
  if (first.length <= batchSize) return first;

  // item.get has no offset: list only IDs, then fetch full metadata for the remaining IDs.
  const index = z.array(itemIdSchema).parse(await rpc("item.get", { hostids, output: ["itemid"] }, signal));
  const itemids = index.map(item => item.itemid);
  if (new Set(itemids).size !== itemids.length) throw new BffError(503, "zabbix_cycle_incomplete");
  const byId = new Map(first.map(item => [item.itemid, item]));
  const missingIds = itemids.filter(id => !byId.has(id));
  const remaining = await readBatches(rpc, missingIds, metadataParams, itemSchema, signal);
  for (const item of remaining) byId.set(item.itemid, item);
  return itemids.map(id => byId.get(id)!);
}

export function readItemValues(rpc: Rpc, itemids: string[], signal?: AbortSignal) {
  return readBatches(rpc, itemids, { output: ["itemid", "lastvalue", "lastclock", "state"] }, itemValueSchema, signal);
}
