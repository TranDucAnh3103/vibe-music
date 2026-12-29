import { t } from '../lib/i18n';
import { createEffect, createUniqueId, onCleanup, type JSX } from 'solid-js';
import { XIcon } from './Icons';

export interface ModalDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  class?: string | undefined;
  children: JSX.Element;
}

/**
 * Native <dialog> modal wrapper styled as a luminous frosted-glass top-layer sheet
 * (modern-web-guidance: dialog + animate-to-from-top-layer).
 */
export function ModalDialog(props: ModalDialogProps) {
  const titleId = `dlg-title-${createUniqueId()}`;
  let dialogRef: HTMLDialogElement | undefined;

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;
    if (props.open && !dlg.open) {
      dlg.showModal();
    } else if (!props.open && dlg.open) {
      dlg.close();
    }
  });

  createEffect(() => {
    const dlg = dialogRef;
    if (!dlg) return;

    const handleClose = () => {
      dlg.returnValue = '';
      props.onClose();
    };
    dlg.addEventListener('close', handleClose);

    // Light-dismiss fallback for browsers without HTMLDialogElement.prototype.closedBy
    let cleanupOutside = () => {};
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e) && dlg.open) {
          dlg.close();
        }
        pressedOutside = false;
      };
      dlg.addEventListener('pointerdown', onDown);
      dlg.addEventListener('pointerup', onUp);
      cleanupOutside = () => {
        dlg.removeEventListener('pointerdown', onDown);
        dlg.removeEventListener('pointerup', onUp);
      };
    }

    onCleanup(() => {
      dlg.removeEventListener('close', handleClose);
      cleanupOutside();
    });
  });

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      class={props.class}
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div class="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
        <div class="flex items-start justify-between gap-3">
          <h1 id={titleId} class="min-w-0 text-lg font-semibold tracking-tight text-[var(--color-text)] [overflow-wrap:anywhere]">
            {props.title}
          </h1>
          <button
            type="button"
            aria-label={t('uiCloseDialog')}
            onClick={() => dialogRef?.close()}
            class="touch-target pressable inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)] sm:size-9"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}
