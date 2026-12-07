"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  PRODUCT_LIMIT,
  ProductPhotoCache,
  emptyPhotoSnapshot,
  painelProductsApi,
  productErrorCode,
  productErrorMessage,
  type PanelProduct,
} from "@/lib/client/painel-products";
import { requestCanceled } from "@/lib/client/request-canceled";
import { useCanEdit } from "@/store/auth.store";
import { PainelIcon } from "./icons";
import { ProductCard } from "./product-card";
import { ProductConfirm } from "./product-confirm";
import { ProductForm, type ProductDraft, type SaveOutcome } from "./product-form";
import { ProductShowcase } from "./product-showcase";

type ListState = { products: PanelProduct[] | null; failed: boolean };
type FormState = { key: number; product: PanelProduct | null; trigger: HTMLElement | null };
type ConfirmState = { product: PanelProduct; trigger: HTMLElement | null };
type ShowState = { index: number; trigger: HTMLElement | null };
type FocusTarget = () => HTMLElement | null | undefined;

const SKELETON_CARDS = 4;
const getEmptySnapshot = () => emptyPhotoSnapshot;

function plural(count: number) {
  return count === 1 ? "1 produto" : `${count} produtos`;
}
function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Módulo Produtos do painel: cadastro (nome, descrição, foto) e vitrine.
 * Fica sempre montado (o shell esconde com `hidden`), para o contador da aba valer com outra aba aberta.
 * Só editores (useCanEdit) veem "Novo produto" e o menu ⋯; os demais só têm a vitrine.
 */
export function ProductsModule({ active, onCount }: { active: boolean; onCount?: (count: number | null) => void }) {
  const canEdit = useCanEdit();
  const rootRef = useRef<HTMLElement>(null);
  const [list, setList] = useState<ListState>({ products: null, failed: false });
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [show, setShow] = useState<ShowState | null>(null);
  const [photoCache] = useState(() => new ProductPhotoCache());
  const photos = useSyncExternalStore(photoCache.subscribe, photoCache.snapshot, getEmptySnapshot);
  const loadSeq = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const focusAfterRender = useRef<FocusTarget | null>(null);
  const loadedOnce = useRef(false);
  const formKey = useRef(0);

  const products = list.products;
  const count = products?.length ?? null;

  // Fechar o menu ao sair da aba (ajuste de estado durante o render, sem efeito).
  if (!active && menuFor !== null) setMenuFor(null);

  const reload = useCallback(async (): Promise<PanelProduct[] | null> => {
    const seq = ++loadSeq.current;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    try {
      const next = await painelProductsApi.list(controller.signal);
      if (seq !== loadSeq.current) return null;
      setList({ products: next, failed: false });
      return next;
    } catch (error) {
      if (seq !== loadSeq.current || requestCanceled(error)) return null;
      setList(previous => ({ ...previous, failed: true }));
      return null;
    }
  }, []);

  // Carrega ao montar (para o contador da aba) e de novo sempre que a aba Produtos é aberta.
  useEffect(() => {
    if (!active && loadedOnce.current) return;
    loadedOnce.current = true;
    void reload();
  }, [active, reload]);
  useEffect(() => () => {
    loadController.current?.abort();
    loadedOnce.current = false;
  }, []);

  useEffect(() => { onCount?.(count); }, [onCount, count]);

  useEffect(() => () => photoCache.dispose(), [photoCache]);
  useEffect(() => { if (products) photoCache.sync(products); }, [photoCache, products]);

  // Foco depois do render (fechar diálogo, salvar, excluir).
  useEffect(() => {
    const target = focusAfterRender.current;
    if (!target) return;
    focusAfterRender.current = null;
    const element = target() ?? rootRef.current?.querySelector<HTMLElement>(".pd-title");
    element?.focus({ preventScroll: true });
  });

  // Menu ⋯: tocar fora fecha.
  useEffect(() => {
    if (menuFor === null) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && (event.target.closest(".pd-menu") || event.target.closest("[data-pd-menu]"))) return;
      setMenuFor(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuFor]);

  const menuButton = (id: string) => rootRef.current?.querySelector<HTMLElement>(`[data-pd-menu="${CSS.escape(id)}"]`);
  const focusLater = (target: FocusTarget) => { focusAfterRender.current = target; };
  const stillThere = (element: HTMLElement | null) => (element && element.isConnected ? element : null);

  function openForm(product: PanelProduct | null, trigger: HTMLElement | null) {
    setMenuFor(null);
    formKey.current += 1;
    setForm({ key: formKey.current, product, trigger });
  }
  function closeForm() {
    const trigger = form?.trigger ?? null;
    setForm(null);
    focusLater(() => stillThere(trigger));
  }
  function askDelete(product: PanelProduct, trigger: HTMLElement | null) {
    setMenuFor(null);
    setConfirm({ product, trigger });
  }
  function cancelDelete() {
    const trigger = confirm?.trigger ?? null;
    setConfirm(null);
    focusLater(() => stillThere(trigger));
  }
  function openShow(index: number, trigger: HTMLElement | null) {
    if (!products?.length) return;
    setMenuFor(null);
    setShow({ index, trigger });
  }
  function closeShow() {
    const trigger = show?.trigger ?? null;
    setShow(null);
    focusLater(() => stillThere(trigger));
  }

  async function save(target: PanelProduct | null, draft: ProductDraft): Promise<SaveOutcome> {
    let current = target;
    // 1) Dados (POST ou PATCH em JSON)
    try {
      if (!current) {
        current = await painelProductsApi.create({ name: draft.name, description: draft.description });
      } else if (current.name !== draft.name || (current.description ?? null) !== draft.description) {
        current = await painelProductsApi.update(current.id, { expectedRevision: current.revision, name: draft.name, description: draft.description });
      }
    } catch (error) {
      const code = productErrorCode(error);
      if (code === "revision_conflict" || code === "not_found") {
        const fresh = await reload();
        const latest = current ? fresh?.find(item => item.id === current?.id) ?? null : null;
        if (code === "not_found" || (fresh && current && !latest)) {
          setForm(previous => previous && { ...previous, product: null });
          return { ok: false, product: null, message: "Este produto foi excluído em outra sessão. A lista foi recarregada; se salvar agora, ele será cadastrado de novo." };
        }
        if (latest) setForm(previous => previous && { ...previous, product: latest });
        return { ok: false, product: latest ?? current, message: productErrorMessage(error) };
      }
      return { ok: false, product: current, message: productErrorMessage(error) };
    }
    // 2) Foto (PUT binário ou DELETE), só se mudou
    const saved = current;
    if (saved !== target) setForm(previous => previous && { ...previous, product: saved });
    try {
      if (draft.photo.kind === "new") {
        current = await painelProductsApi.putPhoto(saved.id, draft.photo.blob);
        if (current.photoVersion) photoCache.prime(current.id, current.photoVersion, draft.photo.blob);
      } else if (draft.photo.kind === "remove" && saved.hasPhoto) {
        current = await painelProductsApi.deletePhoto(saved.id);
      }
    } catch (error) {
      await reload();
      const prefix = !target ? "O produto foi cadastrado, mas a foto não. " : saved !== target ? "Os dados foram salvos, mas a foto não. " : "";
      return { ok: false, product: saved, field: "photo", message: prefix + productErrorMessage(error) };
    }
    // 3) Recarrega a lista, fecha e devolve o foco ao card salvo
    await reload();
    const id = current.id;
    setForm(null);
    focusLater(() => {
      const button = menuButton(id);
      button?.closest(".pd-card")?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      return button;
    });
    return { ok: true };
  }

  async function confirmDelete(): Promise<string | null> {
    const target = confirm?.product;
    if (!target) return null;
    try {
      await painelProductsApi.remove(target.id);
    } catch (error) {
      if (productErrorCode(error) !== "not_found") return productErrorMessage(error);
    }
    const position = products?.findIndex(item => item.id === target.id) ?? -1;
    const fresh = await reload();
    setConfirm(null);
    setForm(null);
    focusLater(() => {
      const remaining = fresh ?? [];
      const next = remaining[Math.min(Math.max(position, 0), remaining.length - 1)];
      return (next && menuButton(next.id)) || rootRef.current?.querySelector<HTMLElement>("[data-pd-new]");
    });
    return null;
  }

  const atLimit = (count ?? 0) >= PRODUCT_LIMIT;
  const formPhoto = form?.product ? photos.get(form.product.id)?.url ?? null : null;

  return (
    <section ref={rootRef} className="pd" aria-labelledby="pd-title">
      <div className="pd-head">
        <div>
          <p className="pd-eyebrow"><PainelIcon name="box" />Catálogo</p>
          <h1 className="pd-title" id="pd-title" tabIndex={-1}>Produtos</h1>
          <p className="pd-sub">
            {count === null
              ? list.failed ? "Lista indisponível" : "Carregando produtos…"
              : count ? `${plural(count)} cadastrado${count === 1 ? "" : "s"} · a vitrine mostra nesta ordem` : "Nenhum produto cadastrado"}
          </p>
        </div>
        <div className="pd-actions">
          <button type="button" className="pd-btn is-secondary" disabled={!count} onClick={event => openShow(0, event.currentTarget)}>
            <PainelIcon name="presentation" />Exibir vitrine
          </button>
          {canEdit && (
            <button type="button" className="pd-btn is-primary" data-pd-new="" disabled={atLimit || products === null} onClick={event => openForm(null, event.currentTarget)}>
              <PainelIcon name="plus" />Novo produto
            </button>
          )}
        </div>
      </div>

      {products === null && !list.failed && (
        <ul className="pd-grid" aria-hidden="true">
          {Array.from({ length: SKELETON_CARDS }, (_, position) => (
            <li key={position} className="pd-card is-sk">
              <span className="pd-ph pd-sk" />
              <span className="pd-body"><span className="pd-sk pd-sk-line" /><span className="pd-sk pd-sk-line" /></span>
            </li>
          ))}
        </ul>
      )}

      {products === null && list.failed && (
        <div className="pd-empty is-error" role="alert">
          <PainelIcon name="alert" />
          <h2>Não foi possível carregar os produtos</h2>
          <p>Confira a conexão com o servidor e tente de novo.</p>
          <button type="button" className="pd-btn is-secondary" onClick={() => { void reload(); }}>
            <PainelIcon name="refresh" />Tentar de novo
          </button>
        </div>
      )}

      {products !== null && products.length === 0 && (
        <div className="pd-empty">
          <PainelIcon name="photo" />
          <h2>Nenhum produto cadastrado</h2>
          {canEdit ? (
            <>
              <p>Cadastre nome, descrição e foto para exibir na vitrine do tablet.</p>
              <button type="button" className="pd-btn is-primary" onClick={event => openForm(null, event.currentTarget)}>
                <PainelIcon name="plus" />Cadastrar o primeiro produto
              </button>
            </>
          ) : (
            <>
              <p>Quando um editor cadastrar produtos, eles aparecem aqui e na vitrine.</p>
              <button type="button" className="pd-btn is-secondary" onClick={() => { void reload(); }}>
                <PainelIcon name="refresh" />Atualizar lista
              </button>
            </>
          )}
        </div>
      )}

      {products !== null && products.length > 0 && (
        <ul className="pd-grid">
          {products.map((product, position) => (
            <ProductCard
              key={product.id}
              product={product}
              index={position}
              photo={photos.get(product.id)}
              canEdit={canEdit}
              menuOpen={menuFor === product.id}
              onShow={openShow}
              onToggleMenu={id => setMenuFor(open => (open === id ? null : id))}
              onCloseMenu={refocus => { setMenuFor(null); if (refocus) focusLater(() => stillThere(refocus)); }}
              onEdit={openForm}
              onDelete={askDelete}
            />
          ))}
        </ul>
      )}

      {products !== null && list.failed && (
        <p className="pd-note is-warn" role="status">
          <span>Não foi possível atualizar a lista. Mostrando a última leitura.</span>
          <button type="button" className="pd-link" onClick={() => { void reload(); }}>Tentar de novo</button>
        </p>
      )}
      {products !== null && canEdit && atLimit && (
        <p className="pd-note">O limite de {PRODUCT_LIMIT} produtos foi atingido. Exclua um produto para cadastrar outro.</p>
      )}
      {products !== null && !canEdit && products.length > 0 && (
        <p className="pd-note">Só editores cadastram, editam e excluem produtos.</p>
      )}

      {form && (
        <ProductForm
          key={form.key}
          product={form.product}
          photoUrl={formPhoto}
          onSave={save}
          onClose={closeForm}
          onDelete={askDelete}
        />
      )}
      {confirm && <ProductConfirm product={confirm.product} onConfirm={confirmDelete} onCancel={cancelDelete} />}
      {show && products && products.length > 0 && (
        <ProductShowcase products={products} startIndex={show.index} photos={photos} onClose={closeShow} />
      )}
    </section>
  );
}
