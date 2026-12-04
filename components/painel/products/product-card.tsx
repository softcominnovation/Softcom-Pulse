"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import type { PanelProduct, ProductPhotoState } from "@/lib/client/painel-products";
import { PainelIcon } from "./icons";
import { ProductPhoto } from "./product-photo";

export function ProductCard({
  product,
  index,
  photo,
  canEdit,
  menuOpen,
  onShow,
  onToggleMenu,
  onCloseMenu,
  onEdit,
  onDelete,
}: {
  product: PanelProduct;
  index: number;
  photo: ProductPhotoState | undefined;
  canEdit: boolean;
  menuOpen: boolean;
  onShow: (index: number, trigger: HTMLElement) => void;
  onToggleMenu: (id: string) => void;
  onCloseMenu: (refocus: HTMLElement | null) => void;
  onEdit: (product: PanelProduct, trigger: HTMLElement) => void;
  onDelete: (product: PanelProduct, trigger: HTMLElement) => void;
}) {
  const menuId = useId();
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>(".pd-mi")?.focus({ preventScroll: true });
  }, [menuOpen]);

  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(".pd-mi") ?? []);
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCloseMenu(moreRef.current);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(at + 1) % items.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(at - 1 + items.length) % items.length].focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1].focus();
    } else if (event.key === "Tab") {
      // Fecha o menu e devolve o foco ao ⋯ (o próximo Tab segue a ordem normal da página).
      event.preventDefault();
      onCloseMenu(moreRef.current);
    }
  }

  return (
    <li className="pd-card">
      <button type="button" className="pd-ph" aria-label={`Exibir ${product.name} na vitrine`} onClick={event => onShow(index, event.currentTarget)}>
        <ProductPhoto product={product} photo={photo} />
        <span className="pd-play" aria-hidden="true"><PainelIcon name="play" /></span>
      </button>
      {canEdit && (
        <>
          <button
            ref={moreRef}
            type="button"
            className="pd-more"
            data-pd-menu={product.id}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label={`Ações de ${product.name}`}
            onClick={() => onToggleMenu(product.id)}
          >
            <PainelIcon name="dots" />
          </button>
          <div ref={menuRef} className="pd-menu" id={menuId} role="menu" aria-label={`Ações de ${product.name}`} hidden={!menuOpen} onKeyDown={menuKeys}>
            <button type="button" className="pd-mi" role="menuitem" onClick={() => onEdit(product, moreRef.current ?? document.body)}>
              <PainelIcon name="pencil" />Editar
            </button>
            <button type="button" className="pd-mi is-danger" role="menuitem" onClick={() => onDelete(product, moreRef.current ?? document.body)}>
              <PainelIcon name="trash" />Excluir
            </button>
          </div>
        </>
      )}
      <div className="pd-body">
        <h2 className="pd-name">{product.name}</h2>
        <p className={product.description ? "pd-desc" : "pd-desc is-empty"}>{product.description || "Sem descrição"}</p>
      </div>
    </li>
  );
}
