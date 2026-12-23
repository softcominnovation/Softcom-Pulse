import { z } from "zod";
import { BffError, protectedResponse, queryParams, jsonBody } from "@/lib/server/bff";
import { readAsgardStorage, saveAsgardStorage } from "@/lib/server/config/asgard-storage";

type Context = { params: Promise<{ hostKey: string }> };
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request, context: Context) {
  return protectedResponse(request, async editor => {
    if (!editor) throw new BffError(403, "editor_required");
    queryParams(request, z.strictObject({}));
    return { data: await readAsgardStorage((await context.params).hostKey) };
  });
}
export function PUT(request: Request, context: Context) {
  return protectedResponse(request, async () => {
    queryParams(request, z.strictObject({}));
    return { data: await saveAsgardStorage((await context.params).hostKey, await jsonBody(request)) };
  });
}
