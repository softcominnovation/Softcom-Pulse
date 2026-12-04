"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { PanelProduct, ProductPhotoSnapshot } from "@/lib/client/painel-products";
import { PainelIcon } from "./icons";
import { useModalDialog } from "./modal";
import { ProductPhoto } from "./product-photo";

export const SLIDE_MS = 8000;
const SWIPE_PX = 60;

/** Vitrine em tela inteira: um produto por vez, 8 s cada, com pausa, anterior/próximo, swipe, setas e Esc. */
export function ProductShowcase({
  products,
  startIndex,
  photos,
  onClose,
}: {
  products: readonly PanelProduct[];
  startIndex: number;
  photos: ProductPhotoSnapshot;
  onClose: () => void;
}) {
  const count = products.length;
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialog = useModalDialog(dialogRef, () => onClose(), { focus: closeRef });
  const [index, setIndex] = useState(() => Math.max(0, Math.min(startIndex, count - 1)));
  const [paused, setPaused] = useState(false);
  const current = Math.max(0, Math.min(index, count - 1));
  const product = products[current];
  // Tempo restante do produto atual: pausar e continuar não reinicia a contagem.
  const clock = useRef({ index: -1, remaining: SLIDE_MS });
  const swipeX = useRef<number | null>(null);

  const step = useCallback((delta: number) => {
    if (count < 1) return;
    setIndex(value => (Math.max(0, Math.min(value, count - 1)) + delta + count) % count);
  }, [count]);

  useEffect(() => {
    if (clock.current.index !== current) clock.current = { index: current, remaining: SLIDE_MS };
    if (paused || count < 2) return;
    const startedAt = performance.now();
    const timer = setTimeout(() => step(1), clock.current.remaining);
    return () => {
      clearTimeout(timer);
      clock.current.remaining = Math.max(0, clock.current.remaining - (performance.now() - startedAt));
    };
  }, [current, paused, count, step]);

  function keys(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "ArrowRight") { event.preventDefault(); step(1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); step(-1); }
  }
  function pointerDown(event: PointerEvent<HTMLDialogElement>) {
    swipeX.current = event.target instanceof Element && event.target.closest("button") ? null : event.clientX;
  }
  function pointerUp(event: PointerEvent<HTMLDialogElement>) {
    const start = swipeX.current;
    swipeX.current = null;
    if (start === null) return;
    const dx = event.clientX - start;
    if (Math.abs(dx) > SWIPE_PX) step(dx < 0 ? 1 : -1);
  }

  if (!product) return null;
  return (
    <dialog
      ref={dialogRef}
      className={`pd-show is-anim${paused ? " is-paused" : ""}`}
      aria-roledescription="carrossel"
      aria-label="Vitrine de produtos"
      style={{ "--dur": `${SLIDE_MS}ms` } as CSSProperties}
      onCancel={dialog.onCancel}
      onClose={dialog.onClose}
      onKeyDown={keys}
      onPointerDown={pointerDown}
      onPointerUp={pointerUp}
      onPointerCancel={() => { swipeX.current = null; }}
    >
      <div className="pd-show-ph" key={`ph-${current}-${product.id}`}>
        <ProductPhoto product={product} photo={photos.get(product.id)} />
      </div>
      <div className="pd-show-tx" aria-live="polite">
        <Fragment key={`tx-${current}-${product.id}`}>
          <p className="pd-show-k">{current + 1} de {count}</p>
          <h2 className="pd-show-n">{product.name}</h2>
          {product.description && <p className="pd-show-d">{product.description}</p>}
        </Fragment>
      </div>
      <button ref={closeRef} type="button" className="pd-sbtn pd-show-x" aria-label="Fechar vitrine" onClick={onClose}>
        <PainelIcon name="x" />
      </button>
      <div className="pd-show-bar">
        <button type="button" className="pd-sbtn" aria-label="Produto anterior" onClick={() => step(-1)}>
          <PainelIcon name="chevL" />
        </button>
        <div className="pd-dots" aria-hidden="true" key={`dots-${current}`}>
          {products.map((item, position) => (
            <i key={item.id} className={position < current ? "done" : position === current ? "on" : undefined} />
          ))}
        </div>
        <button type="button" className="pd-sbtn" aria-label={paused ? "Continuar" : "Pausar"} onClick={() => setPaused(value => !value)}>
          <PainelIcon name={paused ? "play" : "pause"} />
        </button>
        <button type="button" className="pd-sbtn" aria-label="Próximo produto" onClick={() => step(1)}>
          <PainelIcon name="chevR" />
        </button>
      </div>
    </dialog>
  );
}
