import { children, splitProps, type JSX } from 'solid-js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'icon';

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['variant', 'size', 'class', 'type', 'children']);
  const content = children(() => local.children);
  const variant = () => local.variant ?? 'secondary';
  const size = () => local.size ?? 'md';

  const variantClasses = () => {
    switch (variant()) {
      case 'primary':
        return 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)] border border-transparent shadow-[inset_0_1px_0_oklch(100%_0_0/0.28),0_4px_14px_oklch(20%_0.05_210/0.22)] hover:opacity-92';
      case 'danger':
        return 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)] border border-[var(--color-status-error-fg)]/30 hover:opacity-90';
      case 'ghost':
        return 'bg-transparent text-[var(--color-text)] border border-transparent hover:bg-[var(--color-glass-subtle)]';
      default:
        return 'glass-pill text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]';
    }
  };

  const sizeClasses = () => {
    switch (size()) {
      case 'sm':
        return 'min-h-9 px-3 py-1.5 text-xs';
      case 'icon':
        return 'h-9 w-9 p-0 shrink-0';
      default:
        return 'min-h-10 px-4 py-2 text-sm';
    }
  };

  return (
    <button
      type={local.type ?? 'button'}
      class={`pressable inline-flex cursor-pointer items-center justify-center gap-2 rounded-full font-medium disabled:cursor-not-allowed disabled:opacity-55 ${sizeClasses()} ${variantClasses()} ${local.class ?? ''}`}
      {...rest}
    >
      {typeof content() === 'string' ? <span>{content()}</span> : content()}
    </button>
  );
}
