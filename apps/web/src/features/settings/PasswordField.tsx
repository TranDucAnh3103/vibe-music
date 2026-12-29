import { locale, language, t } from '../../lib/i18n';
import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import { EyeIcon, EyeOffIcon } from '../../components/Icons';

export function PasswordField(props: {
  id: string;
  name: string;
  label: string;
  autocomplete: string;
  hint?: string | undefined;
  error?: string | undefined;
  onInput?: ((value: string) => void) | undefined;
  autofocus?: boolean;
}) {
  const [visible, setVisible] = createSignal(false);
  let input!: HTMLInputElement;
  const visibilityLabel = () => language() === 'vi'
    ? t(visible() ? 'hidePassword' : 'showPassword')
    : t(visible() ? 'hideField' : 'showField', [props.label.toLocaleLowerCase(locale())]);
  onMount(() => {
    const form = input.form;
    const mask = () => setVisible(false);
    form?.addEventListener('reset', mask);
    onCleanup(() => form?.removeEventListener('reset', mask));
  });

  return (
    <div class="flex min-w-0 flex-col gap-1.5">
      <label for={props.id} class="text-sm font-medium text-[var(--color-text)]">
        {props.label}
      </label>
      <div class="relative">
        <input
          ref={input}
          id={props.id}
          name={props.name}
          type={visible() ? 'text' : 'password'}
          autocomplete={props.autocomplete}
          autocapitalize="none"
          spellcheck={false}
          required
          autofocus={props.autofocus}
          aria-invalid={props.error ? 'true' : undefined}
          aria-describedby={props.hint || props.error ? `${props.id}-hint` : undefined}
          onInput={(event) => props.onInput?.(event.currentTarget.value)}
          class="form-input w-full !pr-14 [&::-ms-reveal]:hidden"
        />
        <button
          type="button"
          aria-controls={props.id}
          aria-pressed={visible()}
          aria-label={visibilityLabel()}
          title={visibilityLabel()}
          onClick={() => setVisible((previous) => !previous)}
          class="absolute inset-y-0 right-1 my-auto grid size-11 cursor-pointer place-items-center rounded-xl text-[var(--color-text-muted)] hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
        >
          <Show when={visible()} fallback={<EyeIcon class="size-4.5" />}>
            <EyeOffIcon class="size-4.5" />
          </Show>
        </button>
      </div>
      {(props.error || props.hint) && (
        <p id={`${props.id}-hint`} role={props.error ? 'alert' : undefined} class={props.error ? 'text-sm text-[var(--color-status-error-fg)]' : 'text-xs text-[var(--color-text-muted)]'}>{props.error ?? props.hint}</p>
      )}
    </div>
  );
}

export const newPasswordHint = '12–128 bytes. Accented characters and emoji can use more than one byte.';

export function validNewPassword(password: string): boolean {
  const size = new TextEncoder().encode(password).length;
  return size >= 12 && size <= 128;
}
