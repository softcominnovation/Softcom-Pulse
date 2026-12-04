"use client";

import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject, type SyntheticEvent } from "react";

/**
 * `<dialog>` nativo aberto com showModal() enquanto o componente está montado (fica dentro de .painel,
 * então herda os tokens). Fechar = desmontar; o pai decide e devolve o foco.
 * - Esc dispara `onDismiss(false)` (o pai pode recusar, por exemplo durante um salvamento).
 * - Se o navegador fechar à força (Esc repetido sem gesto, no Chrome), chega `onDismiss(true)`.
 * - `backdrop`: tocar fora do diálogo também pede para fechar.
 * Devolve os handlers para espalhar no `<dialog ref={ref}>`.
 */
export function useModalDialog(
  ref: RefObject<HTMLDialogElement | null>,
  onDismiss: (forced: boolean) => void,
  options: { focus?: RefObject<HTMLElement | null>; backdrop?: boolean } = {},
) {
  const pressedOutside = useRef(false);
  const dismiss = useRef(onDismiss);
  const { focus, backdrop = false } = options;

  useEffect(() => { dismiss.current = onDismiss; });
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    focus?.current?.focus({ preventScroll: true });
  }, [focus, ref]);

  return {
    onCancel(event: SyntheticEvent<HTMLDialogElement>) {
      if (!event.cancelable) return;
      event.preventDefault();
      dismiss.current(false);
    },
    onClose() {
      dismiss.current(true);
    },
    onPointerDown(event: PointerEvent<HTMLDialogElement>) {
      pressedOutside.current = backdrop && event.target === event.currentTarget;
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      const outside = pressedOutside.current && event.target === event.currentTarget;
      pressedOutside.current = false;
      if (outside) dismiss.current(false);
    },
  };
}
