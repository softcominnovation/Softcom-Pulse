"use client";

import { useId, useRef, useState } from "react";
import type { PanelProduct } from "@/lib/client/painel-products";
import { useModalDialog } from "./modal";

/** Confirmação de exclusão. `onConfirm` devolve a mensagem de erro, ou null quando deu certo. */
export function ProductConfirm({
  product,
  onConfirm,
  onCancel,
}: {
  product: PanelProduct;
  onConfirm: () => Promise<string | null>;
  onCancel: () => void;
}) {
  const ids = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialog = useModalDialog(dialogRef, forced => { if (forced || !busyRef.current) onCancel(); }, { focus: cancelRef, backdrop: true });

  async function confirm() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const message = await onConfirm();
    busyRef.current = false;
    if (message === null) return;
    setBusy(false);
    setError(message);
  }

  return (
    <dialog ref={dialogRef} className="pd-dlg is-small" aria-labelledby={`${ids}-h`} aria-describedby={`${ids}-t`} aria-busy={busy} {...dialog}>
      <div className="pd-dlg-h"><h2 id={`${ids}-h`}>Excluir produto?</h2></div>
      <p className="pd-confirm-t" id={`${ids}-t`}><b>{product.name}</b> sai do cadastro e da vitrine. Não dá para desfazer.</p>
      <p className="pd-err pd-confirm-err" role="alert">{error}</p>
      <div className="pd-dlg-f is-plain">
        <button ref={cancelRef} type="button" className="pd-btn is-secondary" disabled={busy} onClick={onCancel}>Cancelar</button>
        <button type="button" className="pd-btn is-danger" disabled={busy} onClick={() => { void confirm(); }}>{busy ? "Excluindo…" : "Excluir"}</button>
      </div>
    </dialog>
  );
}
