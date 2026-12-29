import { localizeError, translateText, t } from '../lib/i18n';
import { Show } from 'solid-js';
import { Button } from './Button';
import { AlertTriangleIcon, RefreshIcon, WifiOffIcon } from './Icons';

export interface StateViewProps {
  kind: 'loading' | 'empty' | 'error' | 'offline';
  title: string;
  description: string;
  requestId?: string | undefined;
  onRetry?: (() => void) | undefined;
}

export function StateView(props: StateViewProps) {
  return (
    <div
      role={props.kind === 'error' ? 'alert' : props.kind === 'offline' ? 'status' : undefined}
      class="glass-panel motion-tab-pane flex flex-col items-start gap-3 rounded-2xl p-6"
    >
      <div class="flex items-center gap-2.5">
        <Show when={props.kind === 'error'}>
          <AlertTriangleIcon class="h-5 w-5 text-[var(--color-status-error-fg)]" />
        </Show>
        <Show when={props.kind === 'offline'}>
          <WifiOffIcon class="h-5 w-5 text-[var(--color-status-warn-fg)]" />
        </Show>
        <h2 class="text-base font-semibold text-[var(--color-text)]">{props.title}</h2>
      </div>

      <p class="max-w-prose text-sm text-[var(--color-text-muted)]">{props.kind === 'error' ? localizeError(props.description) : translateText(props.description)}</p>

      <Show when={props.kind === 'loading'}>
        <progress class="h-1.5 w-48 overflow-hidden rounded-full" aria-label={props.title} />
      </Show>

      <Show when={props.requestId}>
        <p class="font-mono text-xs text-[var(--color-text-muted)]">
          {t('uiRequestId')} {props.requestId}
        </p>
      </Show>

      <Show when={props.onRetry}>
        <Button variant="secondary" onClick={props.onRetry}>
          <RefreshIcon class="h-4 w-4" />
          <span>{t('uiRetry')}</span>
        </Button>
      </Show>
    </div>
  );
}
