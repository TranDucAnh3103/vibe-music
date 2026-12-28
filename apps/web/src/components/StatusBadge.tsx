import { AlertTriangleIcon, CheckCircleIcon, ActivityIcon } from './Icons';

export type StatusTone = 'ok' | 'warn' | 'error' | 'neutral';

export interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
}

export function StatusBadge(props: StatusBadgeProps) {
  const styles = () => {
    switch (props.tone) {
      case 'ok':
        return 'bg-[var(--color-status-ok-bg)] text-[var(--color-status-ok-fg)] border-[var(--color-status-ok-fg)]/25';
      case 'warn':
        return 'bg-[var(--color-status-warn-bg)] text-[var(--color-status-warn-fg)] border-[var(--color-status-warn-fg)]/25';
      case 'error':
        return 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)] border-[var(--color-status-error-fg)]/25';
      default:
        return 'bg-[var(--color-surface-subtle)] text-[var(--color-text-muted)] border-[var(--color-border)]';
    }
  };

  const renderIcon = () => {
    switch (props.tone) {
      case 'ok':
        return <CheckCircleIcon class="h-3.5 w-3.5 shrink-0" />;
      case 'warn':
      case 'error':
        return <AlertTriangleIcon class="h-3.5 w-3.5 shrink-0" />;
      default:
        return <ActivityIcon class="h-3.5 w-3.5 shrink-0" />;
    }
  };

  return (
    <span
      class={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles()}`}
    >
      {renderIcon()}
      <span>{props.label}</span>
    </span>
  );
}
