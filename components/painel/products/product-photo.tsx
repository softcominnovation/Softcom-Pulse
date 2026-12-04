"use client";

import type { PanelProduct, ProductPhotoState } from "@/lib/client/painel-products";

export function productInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join("").toUpperCase() || "?";
}

/** Foto do produto (object URL do cache) ou o marcador com as iniciais. */
export function ProductPhoto({ product, photo }: { product: PanelProduct; photo: ProductPhotoState | undefined }) {
  if (product.hasPhoto && photo?.url) {
    // eslint-disable-next-line @next/next/no-img-element -- object URL (blob:) de uma foto autenticada; next/image não se aplica.
    return <img src={photo.url} alt="" draggable={false} />;
  }
  if (product.hasPhoto && photo?.status !== "error") return <span className="pd-noimg is-loading" aria-hidden="true" />;
  return (
    <span className="pd-noimg">
      <b aria-hidden="true">{productInitials(product.name)}</b>
      {product.hasPhoto ? "Foto indisponível" : "Sem foto"}
    </span>
  );
}
