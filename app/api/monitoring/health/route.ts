import { createHash, timingSafeEqual } from "node:crypto";
import { getDatabase } from "@/lib/server/database";
import { pingCache } from "@/lib/server/cache";
import { checkDependencies } from "@/lib/server/health-result";
import { monitoringIntegrityReport } from "@/lib/server/monitoring-health/supervisor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const expected = process.env.PULSE_HEALTH_API_KEY;
  if (!expected || expected.length < 32 || expected.length > 2048) return response({ error: "not_configured" }, 503);
  const provided = request.headers.get("x-api-key");
  if (!provided || provided.length > 2048 || !timingSafeEqual(digest(provided), digest(expected))) return response({ error: "unauthorized" }, 401);
  const dependencies = await checkDependencies(() => getDatabase().query("SELECT 1"), pingCache);
  if (dependencies.status !== "ok") return response(dependencies, 503);
  try {
    const integrity = await monitoringIntegrityReport();
    return response({ ...dependencies, status: integrity.status, integrity }, integrity.status === "ok" ? 200 : 503);
  } catch { return response({ ...dependencies, status: "unavailable", integrity: { status: "unavailable" } }, 503); }
}
