import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  detectPanelPhotoType, panelPhotoContentType, panelPhotoMaxBytes, panelProductLimit, panelProductListSchema, panelProductPatchSchema, panelProductSchema, panelProductWriteSchema,
} from "../lib/config/panel-products.ts";
import { binaryBody, protectedRawResponse } from "../lib/server/bff.ts";
import { issueSession } from "../lib/server/auth/corporate.ts";
import {
  panelProductDelete, panelProductPatch, panelProductPhotoDelete, panelProductPhotoGet, panelProductPhotoPut, panelProductsGet, panelProductsPost,
} from "../lib/server/painel/handlers.ts";

process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.PULSE_DEMO_MODE = "1";
delete process.env.PULSE_E2E;
process.env.PULSE_EDITOR_EMAILS = "editor@example.test";

const user = email => ({ id: 42, nome: "Colaborador", email, administrador: false, empresa: "JP", solicitante: 0, permissoes: [], acessos: [] });
const token = email => issueSession({ accessToken: "a", refreshToken: "r", tokenType: "Bearer", expiresIn: 7200, user: user(email) }).accessToken;
const editor = token("editor@example.test");
const reader = token("reader@example.test");
const base = "http://localhost/api/painel/products";
const call = (bearer, path, { method = "GET", json, body, type, headers = {} } = {}) => new Request(base + path, {
  method,
  headers: {
    ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
    ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(type ? { "Content-Type": type } : {}),
    ...headers,
  },
  body: json !== undefined ? JSON.stringify(json) : body,
});
const params = id => ({ params: Promise.resolve({ id }) });
const resetDemo = () => { delete globalThis.pulsePanelProductsDemo; };

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const webp = Uint8Array.from([...Buffer.from("RIFF"), 30, 0, 0, 0, ...Buffer.from("WEBPVP8L"), 13, 0, 0, 0, 0x2f, 0, 0, 0, 0]);

test("product name is trimmed, required and capped at 80 characters without control characters", () => {
  assert.deepEqual(panelProductWriteSchema.parse({ name: "  Impressora térmica  " }), { name: "Impressora térmica", description: null });
  assert.equal(panelProductWriteSchema.parse({ name: "a".repeat(80) }).name.length, 80);
  for (const name of ["", "   ", "a".repeat(81), "Linha\nquebrada", "Tab\tno nome", "C1\u0085"]) assert.throws(() => panelProductWriteSchema.parse({ name }), JSON.stringify(name));
  assert.throws(() => panelProductWriteSchema.parse({ name: "Ok", extra: true }));
  assert.throws(() => panelProductWriteSchema.parse({ description: "Sem nome" }));
});

test("description is optional, trimmed, empty becomes null and keeps line breaks up to 400 characters", () => {
  assert.equal(panelProductWriteSchema.parse({ name: "A", description: "  " }).description, null);
  assert.equal(panelProductWriteSchema.parse({ name: "A", description: null }).description, null);
  assert.equal(panelProductWriteSchema.parse({ name: "A", description: " Linha 1\nLinha 2 " }).description, "Linha 1\nLinha 2");
  assert.equal(panelProductWriteSchema.parse({ name: "A", description: "d".repeat(400) }).description.length, 400);
  assert.throws(() => panelProductWriteSchema.parse({ name: "A", description: "d".repeat(401) }));
  assert.throws(() => panelProductWriteSchema.parse({ name: "A", description: "bell\u0007" }));
});

test("patch requires the expected revision and keeps omitted fields", () => {
  assert.deepEqual(panelProductPatchSchema.parse({ expectedRevision: 3 }), { expectedRevision: 3 });
  assert.equal(panelProductPatchSchema.parse({ expectedRevision: 1, description: "" }).description, null);
  assert.equal(panelProductPatchSchema.parse({ expectedRevision: 1, displayOrder: 5 }).displayOrder, 5);
  for (const body of [{}, { expectedRevision: 0 }, { expectedRevision: 1.5 }, { expectedRevision: 1, name: " " }, { expectedRevision: 1, displayOrder: -1 }, { expectedRevision: 1, hasPhoto: true }]) {
    assert.throws(() => panelProductPatchSchema.parse(body), JSON.stringify(body));
  }
});

test("photo type comes from the magic bytes and the declared Content-Type", () => {
  assert.equal(detectPanelPhotoType(png), "image/png");
  assert.equal(detectPanelPhotoType(jpeg), "image/jpeg");
  assert.equal(detectPanelPhotoType(webp), "image/webp");
  assert.equal(detectPanelPhotoType(Buffer.from("GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000\u0000\u0000\u0000")), null);
  assert.equal(detectPanelPhotoType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(detectPanelPhotoType(png.slice(0, 8)), null);
  assert.equal(detectPanelPhotoType(Uint8Array.from([...png.slice(0, 12), ...Buffer.from("IDAT"), ...png.slice(16)])), null);
  assert.equal(panelPhotoContentType("image/jpeg"), "image/jpeg");
  assert.equal(panelPhotoContentType(" Image/PNG ; charset=binary"), "image/png");
  for (const value of [null, "", "image/gif", "image/svg+xml", "application/octet-stream", "image/jpg"]) assert.equal(panelPhotoContentType(value), null, String(value));
});

test("binary body is read in full up to the limit and fails with 413 above it", async () => {
  const body = await binaryBody(new Request("http://localhost/x", { method: "PUT", body: png }), 64, "photo_too_large");
  assert.deepEqual(body, png);
  assert.equal((await binaryBody(new Request("http://localhost/x", { method: "PUT" }), 64)).length, 0);
  await assert.rejects(binaryBody(new Request("http://localhost/x", { method: "PUT", body: new Uint8Array(65) }), 64, "photo_too_large"), { status: 413, code: "photo_too_large" });
  const declared = new Request("http://localhost/x", { method: "PUT", body: png, headers: { "Content-Length": "65" } });
  await assert.rejects(binaryBody(declared, 64, "photo_too_large"), { status: 413, code: "photo_too_large" });
  assert.equal(declared.bodyUsed, false, "a declared oversize body is refused before reading");
  let pulled = 0;
  const stream = new ReadableStream({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(40)); } });
  await assert.rejects(binaryBody(new Request("http://localhost/x", { method: "PUT", body: stream, duplex: "half" }), 64, "photo_too_large"), { status: 413, code: "photo_too_large" });
  assert.ok(pulled <= 3, "stops reading once the limit is passed");
});

test("raw protected responses keep the session and editor rules", async () => {
  const ok = () => Promise.resolve(new Response("bytes", { headers: { "Content-Type": "text/plain" } }));
  assert.equal((await protectedRawResponse(new Request(base), ok)).status, 401);
  assert.equal(await (await protectedRawResponse(call(reader, ""), ok)).text(), "bytes");
  const denied = await protectedRawResponse(call(reader, "", { method: "PUT" }), ok);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: { code: "editor_required" } });
});

test("any session lists the demo catalog in display order, only editors write", async () => {
  resetDemo();
  assert.equal((await panelProductsGet(call(null, ""))).status, 401);
  const listed = await panelProductsGet(call(reader, ""));
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get("Cache-Control"), "no-store");
  const { data } = panelProductListSchema.parse(await listed.json());
  assert.deepEqual(data.map(item => item.name), ["Leitor de código de barras", "Impressora térmica", "Balança de checkout"]);
  assert.deepEqual(data.map(item => [item.displayOrder, item.hasPhoto, item.photoVersion, item.revision]), [[0, false, null, 1], [1, false, null, 1], [2, false, null, 1]]);
  assert.match(data[2].description, /PDV/);

  const denied = await panelProductsPost(call(reader, "", { method: "POST", json: { name: "Gaveta" } }));
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: { code: "editor_required" } });
  for (const response of [
    await panelProductPatch(call(reader, "/" + data[0].id, { method: "PATCH", json: { expectedRevision: 1, name: "X" } }), params(data[0].id)),
    await panelProductDelete(call(reader, "/" + data[0].id, { method: "DELETE" }), params(data[0].id)),
    await panelProductPhotoPut(call(reader, "/" + data[0].id + "/photo", { method: "PUT", type: "image/png", body: png }), params(data[0].id)),
    await panelProductPhotoDelete(call(reader, "/" + data[0].id + "/photo", { method: "DELETE" }), params(data[0].id)),
  ]) assert.equal(response.status, 403);

  const invalid = await panelProductsPost(call(editor, "", { method: "POST", json: { name: " " } }));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, "invalid_request");
  assert.equal((await panelProductsPost(call(editor, "", { method: "POST", body: "{}", type: "text/plain" }))).status, 400);

  const created = await panelProductsPost(call(editor, "", { method: "POST", json: { name: "  Gaveta de dinheiro ", description: "" } }));
  assert.equal(created.status, 201);
  const product = panelProductSchema.parse((await created.json()).data);
  assert.deepEqual([product.name, product.description, product.displayOrder, product.revision, product.hasPhoto], ["Gaveta de dinheiro", null, 3, 1, false]);
  assert.equal(panelProductListSchema.parse(await (await panelProductsGet(call(reader, ""))).json()).data.at(-1).id, product.id);
});

test("patch and delete follow the revision and report missing products", async () => {
  resetDemo();
  const [first, second] = panelProductListSchema.parse(await (await panelProductsGet(call(editor, ""))).json()).data;
  const id = first.id;
  const conflict = await panelProductPatch(call(editor, "/" + id, { method: "PATCH", json: { expectedRevision: 9, name: "Outro" } }), params(id));
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), { error: { code: "revision_conflict" } });

  const patched = await panelProductPatch(call(editor, "/" + id, { method: "PATCH", json: { expectedRevision: 1, name: "Leitor 2D", displayOrder: 7 } }), params(id));
  assert.equal(patched.status, 200);
  const updated = (await patched.json()).data;
  assert.deepEqual([updated.name, updated.description, updated.displayOrder, updated.revision], ["Leitor 2D", first.description, 7, 2]);
  const order = panelProductListSchema.parse(await (await panelProductsGet(call(editor, ""))).json()).data.map(item => item.id);
  assert.deepEqual([order[0], order.at(-1)], [second.id, id]);
  const cleared = await panelProductPatch(call(editor, "/" + id, { method: "PATCH", json: { expectedRevision: 2, description: null } }), params(id));
  assert.equal((await cleared.json()).data.description, null);

  const removed = await panelProductDelete(call(editor, "/" + id, { method: "DELETE" }), params(id));
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  const missing = await panelProductDelete(call(editor, "/" + id, { method: "DELETE" }), params(id));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: { code: "not_found" } });
  assert.equal((await panelProductPatch(call(editor, "/" + id, { method: "PATCH", json: { expectedRevision: 3 } }), params(id))).status, 404);
  assert.equal((await panelProductPatch(call(editor, "/nope", { method: "PATCH", json: { expectedRevision: 1 } }), params("nope"))).status, 400);
});

test("the catalog stops at 60 products", async () => {
  resetDemo();
  for (let index = 3; index < panelProductLimit; index += 1) {
    assert.equal((await panelProductsPost(call(editor, "", { method: "POST", json: { name: "Produto " + index } }))).status, 201);
  }
  const full = await panelProductsPost(call(editor, "", { method: "POST", json: { name: "Excedente" } }));
  assert.equal(full.status, 409);
  assert.deepEqual(await full.json(), { error: { code: "product_limit" } });
  resetDemo();
});

test("photo upload validates type and size, serves cacheable bytes and can be removed", async () => {
  resetDemo();
  const [product] = panelProductListSchema.parse(await (await panelProductsGet(call(editor, ""))).json()).data;
  const path = "/" + product.id + "/photo";
  const context = params(product.id);
  const none = await panelProductPhotoGet(call(reader, path), context);
  assert.equal(none.status, 404);
  assert.deepEqual(await none.json(), { error: { code: "not_found" } });

  for (const [type, body] of [["image/gif", png], ["image/png", jpeg], ["image/jpeg", new Uint8Array(0)], ["image/webp", Buffer.from("not an image at all")]]) {
    const rejected = await panelProductPhotoPut(call(editor, path, { method: "PUT", type, body }), context);
    assert.equal(rejected.status, 415, type);
    assert.deepEqual(await rejected.json(), { error: { code: "photo_invalid" } });
  }
  const big = new Uint8Array(panelPhotoMaxBytes + 1);
  big.set(jpeg.slice(0, 4));
  const tooLarge = await panelProductPhotoPut(call(editor, path, { method: "PUT", type: "image/jpeg", body: big }), context);
  assert.equal(tooLarge.status, 413);
  assert.deepEqual(await tooLarge.json(), { error: { code: "photo_too_large" } });

  const saved = await panelProductPhotoPut(call(editor, path, { method: "PUT", type: "image/png", body: png }), context);
  assert.equal(saved.status, 200);
  const withPhoto = panelProductSchema.parse((await saved.json()).data);
  assert.equal(withPhoto.hasPhoto, true);
  assert.equal(withPhoto.revision, product.revision + 1);
  assert.match(withPhoto.photoVersion, /^[0-9a-f]{32}$/);

  const fresh = await panelProductPhotoGet(call(reader, path), context);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("Content-Type"), "image/png");
  assert.equal(fresh.headers.get("Cache-Control"), "private, no-cache");
  assert.equal(fresh.headers.get("ETag"), `"${withPhoto.photoVersion}"`);
  assert.deepEqual(new Uint8Array(await fresh.arrayBuffer()), png);
  const pinned = await panelProductPhotoGet(call(reader, path + "?v=" + withPhoto.photoVersion), context);
  assert.equal(pinned.headers.get("Cache-Control"), "private, max-age=31536000, immutable");
  const stale = await panelProductPhotoGet(call(reader, path + "?v=0123456789abcdef"), context);
  assert.equal(stale.headers.get("Cache-Control"), "private, no-cache");
  const same = await panelProductPhotoGet(call(reader, path, { headers: { "If-None-Match": `W/"other", "${withPhoto.photoVersion}"` } }), context);
  assert.equal(same.status, 304);
  assert.equal(same.headers.get("ETag"), `"${withPhoto.photoVersion}"`);
  assert.equal((await panelProductPhotoGet(call(reader, path + "?v=bad%20value"), context)).status, 400);

  const replaced = panelProductSchema.parse((await (await panelProductPhotoPut(call(editor, path, { method: "PUT", type: "image/jpeg; charset=binary", body: jpeg }), context)).json()).data);
  assert.notEqual(replaced.photoVersion, withPhoto.photoVersion);
  assert.equal(replaced.revision, withPhoto.revision + 1);
  assert.equal((await panelProductPhotoGet(call(reader, path), context)).headers.get("Content-Type"), "image/jpeg");

  const cleared = await panelProductPhotoDelete(call(editor, path, { method: "DELETE" }), context);
  assert.equal(cleared.status, 200);
  const withoutPhoto = panelProductSchema.parse((await cleared.json()).data);
  assert.deepEqual([withoutPhoto.hasPhoto, withoutPhoto.photoVersion, withoutPhoto.revision], [false, null, replaced.revision + 1]);
  assert.equal((await panelProductPhotoGet(call(reader, path), context)).status, 404);
  const again = panelProductSchema.parse((await (await panelProductPhotoDelete(call(editor, path, { method: "DELETE" }), context)).json()).data);
  assert.equal(again.revision, withoutPhoto.revision, "removing a missing photo changes nothing");

  const ghost = "00000000-0000-4000-8000-0000000fffff";
  assert.equal((await panelProductPhotoPut(call(editor, "/" + ghost + "/photo", { method: "PUT", type: "image/png", body: png }), params(ghost))).status, 404);
  assert.equal((await panelProductPhotoDelete(call(editor, "/" + ghost + "/photo", { method: "DELETE" }), params(ghost))).status, 404);
  resetDemo();
});
