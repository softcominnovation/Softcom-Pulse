"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  PRODUCT_DESCRIPTION_MAX,
  PRODUCT_NAME_MAX,
  productErrorMessage,
  resizeImage,
  type PanelProduct,
} from "@/lib/client/painel-products";
import { PainelIcon } from "./icons";
import { useModalDialog } from "./modal";

/** O que fazer com a foto ao salvar: manter a atual, remover, ou enviar uma nova (já reduzida). */
export type PhotoDraft = { kind: "keep" } | { kind: "remove" } | { kind: "new"; blob: Blob; url: string };
export type ProductDraft = { name: string; description: string | null; photo: PhotoDraft };
export type SaveOutcome =
  | { ok: true }
  | { ok: false; message: string; field?: "photo"; product: PanelProduct | null };

export function ProductForm({
  product,
  photoUrl,
  onSave,
  onClose,
  onDelete,
}: {
  /** null = novo produto. Pode mudar com o diálogo aberto (por exemplo, criado mas sem a foto). */
  product: PanelProduct | null;
  /** Foto atual (object URL do cache), para a prévia quando a foto é mantida. */
  photoUrl: string | null;
  onSave: (target: PanelProduct | null, draft: ProductDraft) => Promise<SaveOutcome>;
  onClose: () => void;
  onDelete: (product: PanelProduct, trigger: HTMLElement) => void;
}) {
  const ids = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLLabelElement>(null);
  const draftUrl = useRef<string | null>(null);
  const mounted = useRef(true);
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [photo, setPhoto] = useState<PhotoDraft>({ kind: "keep" });
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [saveError, setSaveError] = useState("");
  const busyRef = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialog = useModalDialog(dialogRef, forced => { if (forced || !busyRef.current) onClose(); }, { focus: nameRef, backdrop: true });

  // Revoga a prévia local da foto ao desmontar.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (draftUrl.current) URL.revokeObjectURL(draftUrl.current);
      draftUrl.current = null;
    };
  }, []);

  function replacePhoto(next: PhotoDraft) {
    if (draftUrl.current) URL.revokeObjectURL(draftUrl.current);
    draftUrl.current = next.kind === "new" ? next.url : null;
    setPhoto(next);
  }

  const showsPhoto = photo.kind === "new" || (photo.kind === "keep" && !!product?.hasPhoto);
  const previewUrl = photo.kind === "new" ? photo.url : photo.kind === "keep" && product?.hasPhoto ? photoUrl : null;

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setPhotoError("");
    setPreparing(true);
    try {
      const blob = await resizeImage(file);
      if (mounted.current) replacePhoto({ kind: "new", blob, url: URL.createObjectURL(blob) });
    } catch {
      if (mounted.current) setPhotoError("Não foi possível ler esta imagem. Use uma foto JPG ou PNG.");
    } finally {
      input.value = "";
      if (mounted.current) setPreparing(false);
    }
  }

  function removePhoto() {
    replacePhoto(product?.hasPhoto ? { kind: "remove" } : { kind: "keep" });
    setPhotoError("");
    pickRef.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || preparing) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("Informe o nome do produto.");
      nameRef.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setSaveError("");
    setPhotoError("");
    let outcome: SaveOutcome;
    try {
      outcome = await onSave(product, { name: trimmed, description: description.trim() || null, photo });
    } catch (error) {
      outcome = { ok: false, message: productErrorMessage(error), product };
    }
    busyRef.current = false;
    if (!mounted.current) return;
    setBusy(false);
    if (outcome.ok) return;
    if (outcome.field === "photo") setPhotoError(outcome.message);
    else setSaveError(outcome.message);
  }

  const nameErrorId = `${ids}-name-err`, photoHintId = `${ids}-ph-hint`, photoErrorId = `${ids}-ph-err`;
  return (
    <dialog ref={dialogRef} className="pd-dlg" aria-labelledby={`${ids}-t`} aria-busy={busy} {...dialog}>
      <form className="pd-form" noValidate onSubmit={submit}>
        <div className="pd-dlg-h">
          <h2 id={`${ids}-t`}>{product ? "Editar produto" : "Novo produto"}</h2>
          <button type="button" className="icon-btn" aria-label="Fechar" disabled={busy} onClick={onClose}>
            <PainelIcon name="x" />
          </button>
        </div>
        <div className="pd-dlg-b">
          <div className="pd-field">
            <span className="pd-lbl" id={`${ids}-ph-l`}>Foto <span className="pd-opt">opcional</span></span>
            <div className="pd-photo">
              <div className={`pd-prev${showsPhoto ? " has-img" : ""}${preparing ? " is-busy" : ""}`}>
                {showsPhoto && previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) da foto escolhida.
                  <img src={previewUrl} alt="Prévia da foto" />
                ) : showsPhoto ? (
                  <span>Carregando foto…</span>
                ) : (
                  <><PainelIcon name="photo" /><span>Sem foto</span></>
                )}
              </div>
              <div className="pd-photo-act">
                <input
                  type="file"
                  className="pd-file"
                  id={`${ids}-file`}
                  accept="image/*"
                  disabled={busy || preparing}
                  aria-labelledby={`${ids}-ph-l ${ids}-pick`}
                  aria-describedby={`${photoHintId} ${photoErrorId}`}
                  onChange={pick}
                />
                <label ref={pickRef} htmlFor={`${ids}-file`} id={`${ids}-pick`} className="pd-btn is-secondary">
                  <PainelIcon name="photo" />{showsPhoto ? "Trocar foto" : "Escolher foto"}
                </label>
                {showsPhoto && (
                  <button type="button" className="pd-ghost is-danger" disabled={busy || preparing} onClick={removePhoto}>
                    <PainelIcon name="trash" />Remover foto
                  </button>
                )}
                <p className="pd-hint" id={photoHintId}>Tire uma foto ou escolha da galeria. JPG ou PNG; a imagem é reduzida para até 1200 px.</p>
                <p className="pd-err" id={photoErrorId} role="alert">{photoError}</p>
              </div>
            </div>
          </div>
          <div className="pd-field">
            <label htmlFor={`${ids}-name`}>Nome <small>{name.length}/{PRODUCT_NAME_MAX}</small></label>
            <input
              ref={nameRef}
              className="pd-in"
              id={`${ids}-name`}
              name="name"
              maxLength={PRODUCT_NAME_MAX}
              autoComplete="off"
              required
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameErrorId}
              value={name}
              onChange={event => {
                setName(event.target.value);
                if (event.target.value.trim()) setNameError("");
              }}
            />
            <p className="pd-err" id={nameErrorId} role="alert">{nameError}</p>
          </div>
          <div className="pd-field">
            <label htmlFor={`${ids}-desc`}>Descrição <small>{description.length}/{PRODUCT_DESCRIPTION_MAX}</small></label>
            <textarea
              className="pd-in"
              id={`${ids}-desc`}
              name="description"
              maxLength={PRODUCT_DESCRIPTION_MAX}
              rows={4}
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </div>
          <p className="pd-err" role="alert">{saveError}</p>
        </div>
        <div className="pd-dlg-f">
          {product && (
            <button type="button" className="pd-ghost is-danger is-left" disabled={busy} onClick={event => onDelete(product, event.currentTarget)}>
              <PainelIcon name="trash" />Excluir
            </button>
          )}
          <button type="button" className="pd-btn is-secondary" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className="pd-btn is-primary" disabled={busy || preparing}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </form>
    </dialog>
  );
}
