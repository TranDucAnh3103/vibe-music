import { createEffect, createUniqueId, onCleanup, type JSX } from 'solid-js';
import { XIcon } from './Icons';

export interface ModalDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: JSX.Element;
}

/**
 * Native <dialog> modal wrapper following modern-web-guidance (`dialog`):
 * - Uses showModal() (no redundant role="dialog" or aria-modal).
 * - Progressive closedby="any" with pointerdown/pointerup outside fallback for Safari.
 * - Resets dialog.returnValue on close so stale values never leak.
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
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-start justify-between gap-3">
          <h1 id={titleId} class="text-lg font-semibold text-[var(--color-text)]">
            {props.title}
          </h1>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={() => dialogRef?.close()}
            class="touch-target inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}
