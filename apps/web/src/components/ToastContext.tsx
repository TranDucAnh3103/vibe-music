import { localizeError, translateText, t } from '../lib/i18n';
import {
  For,
  Show,
  createContext,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { exitMotionMs } from '../lib/motion';
import { XIcon } from './Icons';

export interface ToastOptions {
  message: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  durationMs?: number | undefined;
  tone?: 'info' | 'ok' | 'warn' | 'error' | undefined;
}

export interface ToastItem extends ToastOptions {
  id: number;
}

export interface ToastContextValue {
  toasts: Accessor<ToastItem[]>;
  showToast: (options: ToastOptions | string) => number;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue>();

/**
 * Pure toast notification system adhering to modern-web-guidance: persistent-toast-notifications.
 * - Uses popover="manual" progressively when supported (no light-dismiss).
 * - Suppresses showing while a modal <dialog open> is active.
 * - Pauses auto-dismiss while focus resides inside the toast region.
 * - Mirrors announcements into a polite live region for assistive technology fallback.
 */
export function ToastProvider(props: { children: JSX.Element }) {
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  const [liveMsg, setLiveMsg] = createSignal('');
  const [leaving, setLeaving] = createSignal<ReadonlySet<number>>(new Set());
  const timers = new Map<number, number>();
  let nextId = 1;
  let focusWithinRegion = false;

  const clearTimer = (id: number) => {
    const t = timers.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timers.delete(id);
    }
  };

  const dismissToast = (id: number) => {
    if (leaving().has(id)) return;
    clearTimer(id);
    if (!toasts().some((item) => item.id === id)) return;
    setLeaving((previous) => new Set(previous).add(id));
    timers.set(id, window.setTimeout(() => {
      clearTimer(id);
      setToasts((previous) => previous.filter((item) => item.id !== id));
      setLeaving((previous) => {
        const remaining = new Set(previous);
        remaining.delete(id);
        return remaining;
      });
    }, exitMotionMs));
  };

  const scheduleDismiss = (id: number, durationMs: number) => {
    clearTimer(id);
    if (durationMs <= 0) return;
    const handle = window.setTimeout(() => {
      if (focusWithinRegion) {
        scheduleDismiss(id, 1500);
        return;
      }
      dismissToast(id);
    }, durationMs);
    timers.set(id, handle);
  };

  const announce = (text: string, hasAction: boolean) => {
    const full = hasAction ? t('uiActionsAvailable', [text]) : text;
    if (
      typeof document !== 'undefined' &&
      'ariaNotify' in document &&
      typeof (document as unknown as { ariaNotify?: (m: string) => void }).ariaNotify === 'function'
    ) {
      (document as unknown as { ariaNotify: (m: string) => void }).ariaNotify(full);
    } else {
      setLiveMsg('');
      window.setTimeout(() => setLiveMsg(full), 10);
    }
  };

  const showToast = (raw: ToastOptions | string): number => {
    const options: ToastOptions = typeof raw === 'string' ? { message: raw } : raw;
    // Never surface background toasts while a modal dialog is open.
    if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) {
      return -1;
    }

    const id = nextId++;
    const duration = options.durationMs ?? (options.actionLabel ? 6000 : 3200);
    const item: ToastItem = { ...options, id };

    setToasts((prev) => [...prev.slice(-2), item]);
    announce(item.tone === 'error' ? localizeError(item.message) : translateText(item.message), Boolean(item.actionLabel && item.onAction));
    scheduleDismiss(id, duration);
    return id;
  };

  onCleanup(() => {
    for (const handle of timers.values()) {
      window.clearTimeout(handle);
    }
    timers.clear();
  });

  return (
    <ToastContext.Provider value={{ toasts, showToast, dismissToast }}>
      {props.children}

      <p class="visually-hidden">{t('uiScreenReaderNotifications')}</p>
      <div aria-live="polite" class="visually-hidden">
        {liveMsg()}
      </div>

      <ToastViewport
        toasts={toasts()}
        leaving={leaving()}
        onDismiss={dismissToast}
        onFocusChange={(within) => {
          focusWithinRegion = within;
        }}
      />
    </ToastContext.Provider>
  );
}

function ToastViewport(props: {
  toasts: ToastItem[];
  leaving: ReadonlySet<number>;
  onDismiss: (id: number) => void;
  onFocusChange: (within: boolean) => void;
}) {
  return (
    <Show when={props.toasts.length > 0}>
      <div
        role="region"
        aria-label={t('uiNotifications')}
        onFocusIn={() => props.onFocusChange(true)}
        onFocusOut={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            props.onFocusChange(false);
          }
        }}
        class="pointer-events-none fixed right-3 bottom-44 left-3 z-50 flex flex-col items-stretch gap-2 sm:left-auto sm:w-auto sm:min-w-72 sm:max-w-sm md:right-4 md:bottom-24"
      >
        <For each={props.toasts}>
          {(toast) => (
            <div
              {...({ popover: 'manual' } as Record<string, unknown>)}
              ref={(el) => {
                // Progressive Top-Layer promotion where showPopover() exists.
                if (typeof el.showPopover === 'function') {
                  try {
                    if (!el.matches(':popover-open')) el.showPopover();
                  } catch {
                    // Fallback to fixed wrapper stacking.
                  }
                }
              }}
              inert={props.leaving.has(toast.id)}
              aria-hidden={props.leaving.has(toast.id) ? 'true' : undefined}
              data-leaving={props.leaving.has(toast.id) ? 'true' : undefined}
              class={`toast-item glass-floating pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-2.5 text-sm shadow-[var(--color-shadow-lg)] ${
                toast.tone === 'error'
                  ? 'border-[var(--color-status-error-fg)]/35 text-[var(--color-status-error-fg)]'
                  : 'text-[var(--color-text)]'
              }`}
            >
              <span class="min-w-0 flex-1 font-medium">{toast.tone === 'error' ? localizeError(toast.message) : translateText(toast.message)}</span>

              <Show when={toast.actionLabel && toast.onAction}>
                <button
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    props.onDismiss(toast.id);
                  }}
                  class="touch-target pressable shrink-0 cursor-pointer rounded-full bg-[var(--color-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--color-accent)] hover:opacity-90"
                >
                  {translateText(toast.actionLabel ?? '')}
                </button>
              </Show>

              <button
                type="button"
                aria-label={t('uiCloseNotification')}
                onClick={() => props.onDismiss(toast.id)}
                class="touch-target pressable inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
              >
                <XIcon class="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside <ToastProvider>.');
  }
  return ctx;
}
