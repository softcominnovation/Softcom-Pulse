import { isAxiosError } from "axios";
import { api } from "@/lib/client/api";
import { requestCanceled } from "@/lib/client/request-canceled";
import {
  panelPhotoMaxBytes, panelPhotoMaxSide, panelProductDescriptionMax, panelProductEnvelopeSchema, panelProductLimit,
  panelProductListSchema, panelProductNameMax, type PanelProduct,
} from "@/lib/config/panel-products";

/** Limites do cadastro de produtos do painel: os mesmos do servidor (lib/config/panel-products.ts). */
export const PRODUCT_NAME_MAX = panelProductNameMax;
export const PRODUCT_DESCRIPTION_MAX = panelProductDescriptionMax;
export const PRODUCT_LIMIT = panelProductLimit;
export const PHOTO_MAX_SIDE = panelPhotoMaxSide;
export const PHOTO_QUALITY = 0.82;
export const PHOTO_MAX_BYTES = panelPhotoMaxBytes;

const PHOTO_UPLOAD_TIMEOUT_MS = 30_000;
const PHOTO_DOWNLOAD_TIMEOUT_MS = 20_000;

export type { PanelProduct };
const listSchema = panelProductListSchema;
const itemSchema = panelProductEnvelopeSchema;

export type ProductInput = { name: string; description: string | null };
export type ProductPatch = { expectedRevision: number; name?: string; description?: string | null; displayOrder?: number };

const basePath = "/painel/products";
const productPath = (id: string) => `${basePath}/${encodeURIComponent(id)}`;

/** Cliente da API de produtos do painel (BFF autenticado, via `api`). */
export const painelProductsApi = {
  async list(signal?: AbortSignal) {
    return listSchema.parse((await api.get(basePath, { signal })).data).data;
  },
  async create(input: ProductInput, signal?: AbortSignal) {
    return itemSchema.parse((await api.post(basePath, input, { signal })).data).data;
  },
  async update(id: string, patch: ProductPatch, signal?: AbortSignal) {
    return itemSchema.parse((await api.patch(productPath(id), patch, { signal })).data).data;
  },
  async remove(id: string, signal?: AbortSignal) {
    await api.delete(productPath(id), { signal });
  },
  /** Envia a foto já reduzida como corpo binário cru (JPEG). */
  async putPhoto(id: string, photo: Blob, signal?: AbortSignal) {
    const response = await api.put(`${productPath(id)}/photo`, photo, {
      signal,
      timeout: PHOTO_UPLOAD_TIMEOUT_MS,
      headers: { "Content-Type": "image/jpeg" },
    });
    return itemSchema.parse(response.data).data;
  },
  async deletePhoto(id: string, signal?: AbortSignal) {
    return itemSchema.parse((await api.delete(`${productPath(id)}/photo`, { signal })).data).data;
  },
  /** `<img src>` não manda o Bearer: a foto vem como Blob e vira object URL no cliente. */
  async fetchPhotoBlob(id: string, photoVersion: string | null, signal?: AbortSignal) {
    const response = await api.get<Blob>(`${productPath(id)}/photo`, {
      signal,
      timeout: PHOTO_DOWNLOAD_TIMEOUT_MS,
      responseType: "blob",
      params: photoVersion ? { v: photoVersion } : undefined,
    });
    return response.data;
  },
};

export type ProductErrorCode =
  | "product_limit"
  | "revision_conflict"
  | "photo_too_large"
  | "photo_invalid"
  | "editor_required"
  | "not_found"
  | "invalid_request"
  | "network"
  | "unknown";

const knownCodes = new Set<ProductErrorCode>(["product_limit", "revision_conflict", "photo_too_large", "photo_invalid", "editor_required", "not_found", "invalid_request"]);

/** Código do erro `{ error: { code } }` da API, com fallback pelo status HTTP e para falha de rede. */
export function productErrorCode(error: unknown): ProductErrorCode {
  if (error instanceof PhotoPrepareError) return error.reason === "too_large" ? "photo_too_large" : "photo_invalid";
  if (!isAxiosError(error)) return "unknown";
  if (!error.response) return "network";
  const code: unknown = error.response.data?.error?.code;
  if (typeof code === "string" && knownCodes.has(code as ProductErrorCode)) return code as ProductErrorCode;
  switch (error.response.status) {
    case 400: return "invalid_request";
    case 403: return "editor_required";
    case 404: return "not_found";
    case 413: return "photo_too_large";
    case 415: return "photo_invalid";
    default: return "unknown";
  }
}

const errorMessages: Record<ProductErrorCode, string> = {
  product_limit: `O limite de ${PRODUCT_LIMIT} produtos foi atingido. Exclua um produto para cadastrar outro.`,
  revision_conflict: "Este produto foi alterado em outra sessão. A lista foi recarregada e seu rascunho foi mantido: revise e salve de novo.",
  photo_too_large: "A foto ficou grande demais (máximo de 2 MB). Escolha outra imagem.",
  photo_invalid: "Não foi possível usar esta imagem. Use uma foto JPG, PNG ou WebP.",
  editor_required: "Sua conta não tem permissão para alterar produtos. Só editores cadastram, editam e excluem.",
  not_found: "Este produto não existe mais. A lista foi recarregada.",
  invalid_request: "Confira o nome e a descrição: o nome é obrigatório e os textos têm limite de tamanho.",
  network: "Sem resposta do servidor. Confira a conexão e tente de novo.",
  unknown: "Não foi possível concluir. Tente de novo.",
};

export function productErrorMessage(error: unknown) {
  return errorMessages[productErrorCode(error)];
}

// ── Foto: redução no cliente ──

export class PhotoPrepareError extends Error {
  constructor(readonly reason: "type" | "read" | "too_large") {
    super(`photo_${reason}`);
    this.name = "PhotoPrepareError";
  }
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new PhotoPrepareError("read"));
    image.src = url;
  });
}

/** Reduz a imagem escolhida para até 1200 px no maior lado e gera um JPEG (qualidade 0.82) via canvas. */
export async function resizeImage(file: Blob, maxSide = PHOTO_MAX_SIDE, quality = PHOTO_QUALITY): Promise<Blob> {
  if (!/^image\//.test(file.type || "")) throw new PhotoPrepareError("type");
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) throw new PhotoPrepareError("read");
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoPrepareError("read");
    // JPEG não tem transparência: fundo branco para PNG/WebP com alfa.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new PhotoPrepareError("read");
    if (blob.size > PHOTO_MAX_BYTES) throw new PhotoPrepareError("too_large");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── Foto: cache de object URLs por id + photoVersion ──

export type ProductPhotoState = { version: string; url: string | null; status: "loading" | "ready" | "error" };
export type ProductPhotoSnapshot = ReadonlyMap<string, ProductPhotoState>;
type PhotoEntry = ProductPhotoState & { controller: AbortController | null };
type PhotoFetcher = (id: string, photoVersion: string, signal: AbortSignal) => Promise<Blob>;

export const emptyPhotoSnapshot: ProductPhotoSnapshot = new Map();

/**
 * Guarda um object URL por produto, amarrado ao `photoVersion`. Trocar a versão (ou o produto sumir
 * da lista) aborta a busca pendente e revoga o URL antigo; `dispose()` revoga tudo no unmount.
 * Feito para `useSyncExternalStore` (subscribe/snapshot estáveis).
 */
export class ProductPhotoCache {
  private entries = new Map<string, PhotoEntry>();
  private current: ProductPhotoSnapshot = emptyPhotoSnapshot;
  private listeners = new Set<() => void>();
  private fetcher: PhotoFetcher;

  constructor(fetcher: PhotoFetcher = (id, version, signal) => painelProductsApi.fetchPhotoBlob(id, version, signal)) {
    this.fetcher = fetcher;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.current;

  /** Alinha o cache à lista: busca fotos novas, refaz as que falharam e libera as que saíram. */
  sync(products: readonly PanelProduct[]) {
    const wanted = new Map<string, string>();
    for (const product of products) if (product.hasPhoto && product.photoVersion) wanted.set(product.id, product.photoVersion);
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (wanted.get(id) !== entry.version || entry.status === "error") { this.drop(id, entry); changed = true; }
    }
    for (const [id, version] of wanted) {
      if (this.entries.has(id)) continue;
      this.load(id, version);
      changed = true;
    }
    if (changed) this.emit();
  }

  /** Usa os bytes que acabaram de subir, sem baixar de novo. */
  prime(id: string, version: string, blob: Blob) {
    const previous = this.entries.get(id);
    if (previous) this.drop(id, previous);
    this.entries.set(id, { version, url: URL.createObjectURL(blob), status: "ready", controller: null });
    this.emit();
  }

  dispose() {
    if (!this.entries.size) return;
    for (const [id, entry] of this.entries) this.drop(id, entry);
    this.emit();
  }

  private load(id: string, version: string) {
    const controller = new AbortController();
    const entry: PhotoEntry = { version, url: null, status: "loading", controller };
    this.entries.set(id, entry);
    this.fetcher(id, version, controller.signal).then(blob => {
      if (this.entries.get(id) !== entry) return;
      entry.url = URL.createObjectURL(blob);
      entry.status = "ready";
      entry.controller = null;
      this.emit();
    }, (error: unknown) => {
      if (this.entries.get(id) !== entry || requestCanceled(error)) return;
      entry.status = "error";
      entry.controller = null;
      this.emit();
    });
  }

  private drop(id: string, entry: PhotoEntry) {
    entry.controller?.abort();
    if (entry.url) URL.revokeObjectURL(entry.url);
    this.entries.delete(id);
  }

  private emit() {
    const next = new Map<string, ProductPhotoState>();
    for (const [id, entry] of this.entries) next.set(id, { version: entry.version, url: entry.url, status: entry.status });
    this.current = next;
    for (const listener of this.listeners) listener();
  }
}
