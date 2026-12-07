import "server-only";
import { z } from "zod";
import { uuidSchema } from "../../config/resources.ts";
import { detectPanelPhotoType, panelPhotoContentType, panelPhotoMaxBytes, panelPhotoQuerySchema } from "../../config/panel-products.ts";
import { BffError, binaryBody, jsonBody, protectedRawResponse, protectedResponse, queryParams } from "../bff.ts";
import {
  createPanelProduct, deletePanelProduct, listPanelProducts, readPanelProductPhoto, removePanelProductPhoto, savePanelProductPhoto, updatePanelProduct,
} from "./products.ts";

type Params<K extends string> = { params: Promise<Record<K, string>> };
const emptyQuery = z.strictObject({});
const productId = async (context: Params<"id">) => uuidSchema.parse((await context.params).id);

/** If-None-Match aceita lista e validador fraco (W/"…"); "*" vale para qualquer versão. */
function notModified(request: Request, etag: string) {
  const header = request.headers.get("If-None-Match");
  if (!header) return false;
  return header.split(",").map(tag => tag.trim().replace(/^W\//, "")).some(tag => tag === etag || tag === "*");
}

export function panelProductsGet(request: Request) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    return { data: await listPanelProducts() };
  });
}
export function panelProductsPost(request: Request) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    return { data: await createPanelProduct(await jsonBody(request)) };
  }, 201);
}
export function panelProductPatch(request: Request, context: Params<"id">) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    const id = await productId(context);
    return { data: await updatePanelProduct(id, await jsonBody(request)) };
  });
}
export function panelProductDelete(request: Request, context: Params<"id">) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    await deletePanelProduct(await productId(context));
  }, 204);
}

/** Bytes da foto. Com ?v= igual à versão atual, o navegador guarda para sempre; sem ele (ou com versão velha), revalida pelo ETag. */
export function panelProductPhotoGet(request: Request, context: Params<"id">) {
  return protectedRawResponse(request, async () => {
    const query = queryParams(request, panelPhotoQuerySchema);
    const photo = await readPanelProductPhoto(await productId(context));
    const etag = `"${photo.version}"`;
    const headers = {
      "Cache-Control": query.v === photo.version ? "private, max-age=31536000, immutable" : "private, no-cache",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    };
    if (notModified(request, etag)) return new Response(null, { status: 304, headers });
    return new Response(photo.bytes, { status: 200, headers: { ...headers, "Content-Type": photo.mime } });
  });
}
/** Corpo binário cru (image/jpeg, image/png ou image/webp, até 2 MiB). O tipo declarado precisa bater com os magic bytes. */
export function panelProductPhotoPut(request: Request, context: Params<"id">) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    const id = await productId(context);
    const mime = panelPhotoContentType(request.headers.get("Content-Type"));
    if (!mime) throw new BffError(415, "photo_invalid");
    const bytes = await binaryBody(request, panelPhotoMaxBytes, "photo_too_large");
    if (detectPanelPhotoType(bytes) !== mime) throw new BffError(415, "photo_invalid");
    return { data: await savePanelProductPhoto(id, bytes, mime) };
  });
}
export function panelProductPhotoDelete(request: Request, context: Params<"id">) {
  return protectedResponse(request, async () => {
    queryParams(request, emptyQuery);
    return { data: await removePanelProductPhoto(await productId(context)) };
  });
}
