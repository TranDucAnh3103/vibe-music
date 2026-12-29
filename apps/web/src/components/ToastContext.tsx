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
import { XIcon } from './Icons';

export interface ToastOptions {
  message: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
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
const TOAST_DURATION_MS = 1500;
const MAX_TOASTS = 3;

/**
 * Pure toast notification system adhering to modern-web-guidance: persistent-toast-notifications.
 * - Suppresses showing while a modal <dialog open> is active.
 * - Mirrors announcements into a polite live region for assistive technology fallback.
 */
export function ToastProvider(props: { children: JSX.Element }) {
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  const [liveMsg, setLiveMsg] = createSignal('');
  const timers = new Map<number, number>();
  let nextId = 1;

  const clearTimer = (id: number) => {
    const timer = timers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(id);
    }
  };

  const dismissToast = (id: number) => {
    clearTimer(id);
    setToasts((previous) => previous.filter((item) => item.id !== id));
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
    const item: ToastItem = { ...options, id };

    const previous = toasts();
    const keep = MAX_TOASTS - 1;
    for (const expired of previous.slice(keep)) clearTimer(expired.id);
    setToasts([item, ...previous.slice(0, keep)]);
    announce(item.tone === 'error' ? localizeError(item.message) : translateText(item.message), Boolean(item.actionLabel && item.onAction));
    timers.set(id, window.setTimeout(() => dismissToast(id), TOAST_DURATION_MS));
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
        onDismiss={dismissToast}
      />
    </ToastContext.Provider>
  );
}

function ToastViewport(props: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  return (
    <Show when={props.toasts.length > 0}>
      <div
        role="region"
        aria-label={t('uiNotifications')}
        class="toast-viewport pointer-events-none fixed z-[80] flex flex-col items-stretch gap-2"
      >
        <For each={props.toasts}>
          {(toast) => (
            <div
              class={`toast-item glass-floating pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-2.5 text-sm shadow-[var(--color-shadow-lg)] ${
                toast.tone === 'error'
                  ? 'border-[var(--color-status-error-fg)]/35 text-[var(--color-status-error-fg)]'
                  : 'text-[var(--color-text)]'
              }`}
            >
              <span class="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{toast.tone === 'error' ? localizeError(toast.message) : translateText(toast.message)}</span>

              <Show when={toast.actionLabel && toast.onAction}>
                <button
                  type="button"
                  onClick={() => {
                    props.onDismiss(toast.id);
                    toast.onAction?.();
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
