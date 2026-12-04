import { z } from "zod";

/** Painel pessoal (tablet): catálogo de produtos com nome, descrição e foto. Puro: serve ao servidor, ao cliente e aos testes. */
export const panelProductLimit = 60;
export const panelProductNameMax = 80;
export const panelProductDescriptionMax = 400;
export const panelPhotoMaxBytes = 2 * 1024 * 1024;
/** O cliente reduz a foto para este lado máximo, em JPEG, antes de enviar. */
export const panelPhotoMaxSide = 1200;
export const panelPhotoMimeTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export type PanelPhotoMime = typeof panelPhotoMimeTypes[number];

const control = /[\u0000-\u001F\u007F-\u009F]/;
const multilineControl = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const name = z.string().trim().min(1).max(panelProductNameMax).refine(value => !control.test(value));
const description = (missing: "null" | "keep") => z.string().trim().max(panelProductDescriptionMax).nullable().optional().transform((value, context) => {
  if (value === undefined) return missing === "null" ? null : undefined;
  if (value === null || value === "") return null;
  if (multilineControl.test(value)) { context.addIssue({ code: "custom", message: "Valor inválido." }); return z.NEVER; }
  return value;
});

export const panelProductWriteSchema = z.strictObject({
  name,
  description: description("null"),
});
export const panelProductPatchSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  name: name.optional(),
  description: description("keep"),
  displayOrder: z.number().int().min(0).max(1000000).optional(),
});
export type PanelProductInput = z.infer<typeof panelProductWriteSchema>;
export type PanelProductPatch = z.infer<typeof panelProductPatchSchema>;

export const panelPhotoVersionSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
export const panelPhotoQuerySchema = z.strictObject({ v: panelPhotoVersionSchema.optional() });

export const panelProductSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  hasPhoto: z.boolean(),
  /** Muda a cada troca de foto; o cliente usa como chave de cache (?v=). */
  photoVersion: z.string().nullable(),
  displayOrder: z.number().int(),
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type PanelProduct = z.infer<typeof panelProductSchema>;
export const panelProductListSchema = z.object({ data: z.array(panelProductSchema) });
export const panelProductEnvelopeSchema = z.object({ data: panelProductSchema });

/** Content-Type aceito no envio da foto (sem parâmetros, sem diferenciar maiúsculas); outro valor dá null. */
export function panelPhotoContentType(header: string | null | undefined): PanelPhotoMime | null {
  const value = header?.split(";")[0].trim().toLowerCase() ?? "";
  return (panelPhotoMimeTypes as readonly string[]).includes(value) ? value as PanelPhotoMime : null;
}

function ascii(bytes: Uint8Array, offset: number, text: string) {
  for (let index = 0; index < text.length; index += 1) if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  return true;
}
/** Tipo real da imagem pelos bytes iniciais (magic bytes); null quando não é JPEG, PNG ou WebP. */
export function detectPanelPhotoType(bytes: Uint8Array): PanelPhotoMime | null {
  if (bytes.length < 16) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, "PNG\r\n\u001a\n") && ascii(bytes, 12, "IHDR")) return "image/png";
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP") && (ascii(bytes, 12, "VP8 ") || ascii(bytes, 12, "VP8L") || ascii(bytes, 12, "VP8X"))) return "image/webp";
  return null;
}
