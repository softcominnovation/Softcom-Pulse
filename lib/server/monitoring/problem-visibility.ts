import "server-only";
import { z } from "zod";
import type { Overview, Problem, ReadResult } from "../../monitoring/contracts.ts";
import { getDatabase } from "../database.ts";
import { BffError } from "../bff.ts";
import { isDemoMode } from "./demo-data.ts";

export const problemIdSchema = z.string().min(1).max(256).regex(/^[a-zA-Z0-9_-]+$/);
export const problemVisibilitySchema = z.strictObject({ hiddenFromDashboard: z.boolean() });
const prefix = "problem_visibility:";
const demoState = globalThis as unknown as { pulseHiddenDemoProblems?: Set<string> };
function demoHidden() { return demoState.pulseHiddenDemoProblems ??= new Set<string>(); }

export async function applyOverviewProblemVisibility<T extends ReadResult<Overview>>(result: T): Promise<T> {
  const visible = (await applyProblemVisibility(result.data.problems)).filter(problem => !problem.hiddenFromDashboard);
  const visibleIds = new Set(visible.map(problem => problem.id));
  return { ...result, data: { ...result.data, problems: visible, blocks: result.data.blocks.map(block => block.type === "problems"
    ? { ...block, data: (block.data as Problem[]).filter(problem => visibleIds.has(problem.id)) } : block) } };
}

/** One independent setting per occurrence; no notification or source state is changed. */
export async function applyProblemVisibility(problems: Problem[]): Promise<Problem[]> {
  if (!problems.length) return [];
  let hidden: Set<string>;
  if (isDemoMode()) hidden = demoHidden();
  else {
    try {
      const { rows } = await getDatabase().query<{ key: string }>(
        "SELECT key FROM pulse_settings WHERE key = ANY($1::text[]) AND value->>'hiddenFromDashboard'='true'",
        [problems.map(problem => prefix + problem.id)],
      );
      hidden = new Set(rows.map(row => row.key.slice(prefix.length)));
    } catch (error) { throw new BffError(503, "database_unavailable", error); }
  }
  return problems.map(problem => ({ ...problem, hiddenFromDashboard: hidden.has(problem.id) }));
}

export async function saveProblemVisibility(id: string, hiddenFromDashboard: boolean) {
  if (isDemoMode()) {
    if (hiddenFromDashboard) demoHidden().add(id); else demoHidden().delete(id);
  } else {
    try {
      if (hiddenFromDashboard) await getDatabase().query(
        "INSERT INTO pulse_settings(key,value,updated_at) VALUES($1,$2::jsonb,now()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()",
        [prefix + id, JSON.stringify({ hiddenFromDashboard: true })],
      );
      else await getDatabase().query("DELETE FROM pulse_settings WHERE key=$1", [prefix + id]);
    } catch (error) { throw new BffError(503, "database_unavailable", error); }
  }
  return { id, hiddenFromDashboard };
}
