import { splitProps, type JSX } from 'solid-js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['variant', 'class', 'type']);
  const variant = () => local.variant ?? 'secondary';

  const variantClasses = () => {
    switch (variant()) {
      case 'primary':
        return 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)] border border-transparent hover:opacity-92';
      case 'danger':
        return 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)] border border-[var(--color-status-error-fg)]/30 hover:opacity-90';
      case 'ghost':
        return 'bg-transparent text-[var(--color-text)] border border-transparent hover:bg-[var(--color-surface-subtle)]';
      default:
        return 'bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)] hover:bg-[var(--color-surface-subtle)]';
    }
  };

  return (
    <button
      type={local.type ?? 'button'}
      class={`touch-target inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-[background-color,border-color,color,opacity] duration-150 disabled:cursor-not-allowed disabled:opacity-55 ${variantClasses()} ${local.class ?? ''}`}
      {...rest}
    />
  );
}
