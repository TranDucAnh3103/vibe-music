import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLongPress } from '../lib/longPress';

function makePointerEvent(
  type: string,
  opts: { pointerType?: string; clientX?: number; clientY?: number; target?: Element } = {},
): PointerEvent {
  const target = opts.target ?? document.createElement('div');
  const event = {
    type,
    pointerType: opts.pointerType ?? 'touch',
    clientX: opts.clientX ?? 120,
    clientY: opts.clientY ?? 240,
    target,
  };
  return event as unknown as PointerEvent;
}

describe('createLongPress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens immediately on desktop right-click and prevents default menu', () => {
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen });
    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      clientX: 40,
      clientY: 80,
    } as unknown as MouseEvent;

    lp.onContextMenu(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ x: 40, y: 80 });
  });

  it('opens after hold delay on touch and suppresses the following click once', () => {
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen, delayMs: 450 });

    lp.onPointerDown(makePointerEvent('pointerdown', { pointerType: 'touch', clientX: 50, clientY: 90 }));
    vi.advanceTimersByTime(449);
    expect(onOpen).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onOpen).toHaveBeenCalledWith({ x: 50, y: 90 });
    expect(lp.consumeLongPressClick()).toBe(true);
    expect(lp.consumeLongPressClick()).toBe(false);
  });

  it('cancels when finger moves beyond tolerance (scroll or swipe)', () => {
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen, delayMs: 450, moveTolerancePx: 10 });

    lp.onPointerDown(makePointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    lp.onPointerMove(makePointerEvent('pointermove', { clientX: 115, clientY: 100 }));
    vi.advanceTimersByTime(500);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('cancels on pointerUp, pointerCancel, and dispose', () => {
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen, delayMs: 450 });

    lp.onPointerDown(makePointerEvent('pointerdown'));
    lp.onPointerUp();
    vi.advanceTimersByTime(500);
    expect(onOpen).not.toHaveBeenCalled();

    lp.onPointerDown(makePointerEvent('pointerdown'));
    lp.onPointerCancel();
    vi.advanceTimersByTime(500);
    expect(onOpen).not.toHaveBeenCalled();

    lp.onPointerDown(makePointerEvent('pointerdown'));
    lp.dispose();
    vi.advanceTimersByTime(500);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('ignores mouse pointerdown, form inputs, and disabled state', () => {
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen, delayMs: 100 });

    lp.onPointerDown(makePointerEvent('pointerdown', { pointerType: 'mouse' }));
    const input = document.createElement('input');
    lp.onPointerDown(makePointerEvent('pointerdown', { pointerType: 'touch', target: input }));
    vi.advanceTimersByTime(200);
    expect(onOpen).not.toHaveBeenCalled();

    const disabledLp = createLongPress({ onOpen, delayMs: 100, disabled: () => true });
    disabledLp.onPointerDown(makePointerEvent('pointerdown', { pointerType: 'touch' }));
    disabledLp.onContextMenu({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      clientX: 1,
      clientY: 2,
    } as unknown as MouseEvent);
    vi.advanceTimersByTime(200);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
