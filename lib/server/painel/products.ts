import "server-only";
import { ZodError } from "zod";
import type { Prisma } from "../../../generated/prisma/client.ts";
import {
  panelProductLimit, panelProductPatchSchema, panelProductWriteSchema,
  type PanelPhotoMime, type PanelProduct, type PanelProductInput, type PanelProductPatch,
} from "../../config/panel-products.ts";
import { BffError } from "../bff.ts";
import { getPrisma } from "../prisma.ts";
import { isDemoMode } from "../monitoring/demo-data.ts";

type ProductRow = { id: string; name: string; description: string | null; photoVersion: string | null; displayOrder: number; revision: number; createdAt: Date; updatedAt: Date };
export type PanelPhoto = { bytes: Uint8Array<ArrayBuffer>; mime: string; version: string };
type Store = {
  list(): Promise<PanelProduct[]>;
  create(input: PanelProductInput): Promise<PanelProduct>;
  update(id: string, patch: PanelProductPatch): Promise<PanelProduct>;
  remove(id: string): Promise<void>;
  readPhoto(id: string): Promise<PanelPhoto>;
  savePhoto(id: string, bytes: Uint8Array<ArrayBuffer>, mime: PanelPhotoMime): Promise<PanelProduct>;
  removePhoto(id: string): Promise<PanelProduct>;
};

const notFound = () => new BffError(404, "not_found");
const photoVersion = () => crypto.randomUUID().replaceAll("-", "");
function publicProduct(row: ProductRow): PanelProduct {
  return {
    id: row.id, name: row.name, description: row.description, hasPhoto: row.photoVersion !== null, photoVersion: row.photoVersion,
    displayOrder: row.displayOrder, revision: row.revision, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}
function changesOf(patch: PanelProductPatch) {
  const { expectedRevision, ...changes } = patch;
  void expectedRevision;
  return changes;
}

// ── PostgreSQL: a foto fica na própria linha (bytea) e nunca entra nas listagens. ──
const rowSelect = {
  id: true, name: true, description: true, photoVersion: true, displayOrder: true, revision: true, createdAt: true, updatedAt: true,
} satisfies Prisma.PanelProductSelect;
const lockWrites = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(734021013::bigint)`;

async function database<T>(action: () => Promise<T>) {
  try { return await action(); }
  catch (error) { if (error instanceof BffError || error instanceof ZodError) throw error; throw new BffError(503, "database_unavailable"); }
}
async function existing(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.panelProduct.findUnique({ where: { id }, select: rowSelect });
  if (!row) throw notFound();
  return row;
}
const databaseStore: Store = {
  list: () => database(async () => (await getPrisma().panelProduct.findMany({
    select: rowSelect, orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  })).map(publicProduct)),
  create: input => database(() => getPrisma().$transaction(async tx => {
    await lockWrites(tx);
    const totals = await tx.panelProduct.aggregate({ _count: { _all: true }, _max: { displayOrder: true } });
    if (totals._count._all >= panelProductLimit) throw new BffError(409, "product_limit");
    return tx.panelProduct.create({ data: { name: input.name, description: input.description ?? null, displayOrder: (totals._max.displayOrder ?? -1) + 1 }, select: rowSelect });
  })).then(publicProduct),
  update: (id, patch) => database(() => getPrisma().$transaction(async tx => {
    await lockWrites(tx);
    const current = await existing(tx, id);
    if (current.revision !== patch.expectedRevision) throw new BffError(409, "revision_conflict");
    return tx.panelProduct.update({ where: { id }, data: { ...changesOf(patch), revision: { increment: 1 } }, select: rowSelect });
  })).then(publicProduct),
  remove: id => database(() => getPrisma().$transaction(async tx => {
    await lockWrites(tx);
    const deleted = await tx.panelProduct.deleteMany({ where: { id } });
    if (!deleted.count) throw notFound();
  })),
  readPhoto: id => database(async () => {
    const row = await getPrisma().panelProduct.findUnique({ where: { id }, select: { photo: true, photoMime: true, photoVersion: true } });
    if (!row?.photo || !row.photoMime || !row.photoVersion) throw notFound();
    return { bytes: row.photo, mime: row.photoMime, version: row.photoVersion };
  }),
  savePhoto: (id, bytes, mime) => database(() => getPrisma().$transaction(async tx => {
    await lockWrites(tx);
    await existing(tx, id);
    return tx.panelProduct.update({
      where: { id },
      data: { photo: bytes, photoMime: mime, photoSize: bytes.byteLength, photoVersion: photoVersion(), revision: { increment: 1 } },
      select: rowSelect,
    });
  })).then(publicProduct),
  removePhoto: id => database(() => getPrisma().$transaction(async tx => {
    await lockWrites(tx);
    const current = await existing(tx, id);
    if (current.photoVersion === null) return current;
    return tx.panelProduct.update({ where: { id }, data: { photo: null, photoMime: null, photoSize: null, photoVersion: null, revision: { increment: 1 } }, select: rowSelect });
  })).then(publicProduct),
};

// ── Modo demo: memória do processo, sem banco. Começa com os três exemplos do protótipo, sem foto. ──
type DemoItem = { row: ProductRow; photo: PanelPhoto | null };
const demoState = globalThis as unknown as { pulsePanelProductsDemo?: Map<string, DemoItem> };
function demoSeed() {
  const examples = [
    { name: "Leitor de código de barras", description: "Leitor sem fio para o caixa. Lê códigos 1D e 2D, inclusive na tela do celular, e conecta por USB ou Bluetooth." },
    { name: "Impressora térmica", description: "Imprime cupons e comprovantes em 80 mm, com corte automático. Funciona na rede da loja ou por USB." },
    { name: "Balança de checkout", description: "Integrada ao PDV: envia o peso direto para a venda, sem digitação." },
  ];
  const base = Date.now() - 60 * 60 * 1000;
  return new Map(examples.map((example, index): [string, DemoItem] => {
    const id = `00000000-0000-4000-8000-00000000c00${index + 1}`;
    const at = new Date(base + index * 1000);
    return [id, { row: { id, ...example, photoVersion: null, displayOrder: index, revision: 1, createdAt: at, updatedAt: at }, photo: null }];
  }));
}
function demoItems() {
  demoState.pulsePanelProductsDemo ??= demoSeed();
  return demoState.pulsePanelProductsDemo;
}
function demoItem(id: string) {
  const item = demoItems().get(id);
  if (!item) throw notFound();
  return item;
}
function demoTouch(item: DemoItem, changes: Partial<ProductRow>) {
  item.row = { ...item.row, ...changes, revision: item.row.revision + 1, updatedAt: new Date() };
  return publicProduct(item.row);
}
const demoStore: Store = {
  list: async () => [...demoItems().values()].map(item => item.row)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map(publicProduct),
  create: async input => {
    const items = demoItems();
    if (items.size >= panelProductLimit) throw new BffError(409, "product_limit");
    const now = new Date();
    const displayOrder = Math.max(-1, ...[...items.values()].map(item => item.row.displayOrder)) + 1;
    const row: ProductRow = { id: crypto.randomUUID(), name: input.name, description: input.description ?? null, photoVersion: null, displayOrder, revision: 1, createdAt: now, updatedAt: now };
    items.set(row.id, { row, photo: null });
    return publicProduct(row);
  },
  update: async (id, patch) => {
    const item = demoItem(id);
    if (item.row.revision !== patch.expectedRevision) throw new BffError(409, "revision_conflict");
    const changes = Object.fromEntries(Object.entries(changesOf(patch)).filter(([, value]) => value !== undefined)) as Partial<ProductRow>;
    return demoTouch(item, changes);
  },
  remove: async id => {
    if (!demoItems().delete(id)) throw notFound();
  },
  readPhoto: async id => {
    const { photo } = demoItem(id);
    if (!photo) throw notFound();
    return photo;
  },
  savePhoto: async (id, bytes, mime) => {
    const item = demoItem(id);
    item.photo = { bytes, mime, version: photoVersion() };
    return demoTouch(item, { photoVersion: item.photo.version });
  },
  removePhoto: async id => {
    const item = demoItem(id);
    if (!item.photo) return publicProduct(item.row);
    item.photo = null;
    return demoTouch(item, { photoVersion: null });
  },
};

const store = () => isDemoMode() ? demoStore : databaseStore;
export function listPanelProducts() {
  return store().list();
}
export async function createPanelProduct(body: unknown) {
  return store().create(panelProductWriteSchema.parse(body));
}
export async function updatePanelProduct(id: string, body: unknown) {
  return store().update(id, panelProductPatchSchema.parse(body));
}
export function deletePanelProduct(id: string) {
  return store().remove(id);
}
export function readPanelProductPhoto(id: string) {
  return store().readPhoto(id);
}
export function savePanelProductPhoto(id: string, bytes: Uint8Array<ArrayBuffer>, mime: PanelPhotoMime) {
  return store().savePhoto(id, bytes, mime);
}
export function removePanelProductPhoto(id: string) {
  return store().removePhoto(id);
}
