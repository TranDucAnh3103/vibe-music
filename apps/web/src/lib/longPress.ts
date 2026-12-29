export interface LongPressOptions {
  /** Called with viewport coordinates when user right-clicks (desktop) or long-presses (touch). */
  onOpen: (pos: { x: number; y: number }) => void;
  delayMs?: number;
  moveTolerancePx?: number;
  disabled?: () => boolean;
}

export interface LongPressHandlers {
  onContextMenu: (e: MouseEvent) => void;
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  /** Call inside click handlers to ignore the synthetic click that follows a long-press. */
  consumeLongPressClick: () => boolean;
  dispose: () => void;
}

/**
 * Unified desktop right-click + mobile touch long-press recognizer.
 * Cancels immediately if finger moves beyond `moveTolerancePx` so scrolling
 * and horizontal swipe-to-queue gestures never trigger the action sheet.
 */
export function createLongPress(options: LongPressOptions): LongPressHandlers {
  const delay = options.delayMs ?? 450;
  const tol = options.moveTolerancePx ?? 8;

  let timer: number | undefined;
  let startX = 0;
  let startY = 0;
  let active = false;
  let fired = false;
  let scrollBound = false;

  const unbindScroll = () => {
    if (!scrollBound) return;
    scrollBound = false;
    window.removeEventListener('scroll', cancel, { capture: true });
  };

  const cancel = () => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    active = false;
    unbindScroll();
  };

  const bindScroll = () => {
    if (scrollBound) return;
    scrollBound = true;
    window.addEventListener('scroll', cancel, { capture: true, passive: true });
  };

  const onContextMenu = (e: MouseEvent) => {
    if (options.disabled?.()) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
    options.onOpen({ x: e.clientX, y: e.clientY });
  };

  const onPointerDown = (e: PointerEvent) => {
    if (options.disabled?.()) return;
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) {
      // Allow long-press on row/card text buttons, skip form inputs & sliders.
      if (e.target.closest('input, select, textarea, [role="slider"]')) return;
    }
    cancel();
    active = true;
    fired = false;
    startX = e.clientX;
    startY = e.clientY;
    bindScroll();
    const x = e.clientX;
    const y = e.clientY;
    timer = window.setTimeout(() => {
      timer = undefined;
      unbindScroll();
      if (!active) return;
      active = false;
      fired = true;
      try {
        navigator.vibrate?.(12);
      } catch {
        // Ignore browsers blocking haptics.
      }
      options.onOpen({ x, y });
    }, delay);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!active) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > tol) {
      cancel();
    }
  };

  const onPointerUp = () => {
    cancel();
  };

  const onPointerCancel = () => {
    cancel();
  };

  const consumeLongPressClick = () => {
    if (!fired) return false;
    fired = false;
    return true;
  };

  return {
    onContextMenu,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    consumeLongPressClick,
    dispose: cancel,
  };
}
