import { Show, createEffect, createSignal, onMount } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/Button';
import { AlertTriangleIcon, EyeIcon, EyeOffIcon } from '../../components/Icons';
import { useAuth } from './authContext';

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [showPassword, setShowPassword] = createSignal(false);
  const [submitting, setSubmitting] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);
  const [userTouched, setUserTouched] = createSignal(false);
  const [passTouched, setPassTouched] = createSignal(false);

  onMount(() => {
    document.title = 'Sign in | Vibe Music';
  });

  createEffect(() => {
    if (auth.status() === 'authenticated') {
      navigate('/', { replace: true });
    }
  });

  const userError = () =>
    userTouched() && username().trim().length === 0 ? 'Enter your username.' : null;
  const passError = () =>
    passTouched() && password().length === 0 ? 'Enter your password.' : null;

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    setUserTouched(true);
    setPassTouched(true);
    setFormError(null);

    const trimmedUser = username().trim();
    const rawPass = password();

    if (!trimmedUser) {
      document.getElementById('username')?.focus();
      return;
    }
    if (!rawPass) {
      document.getElementById('current-password')?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await auth.login(trimmedUser, rawPass);
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setFormError('Invalid username or password. Check your details and try again.');
        } else if (err.status === 429 || err.status === 503) {
          setFormError('Too many sign-in attempts right now. Wait a moment and try again.');
        } else if (err.isNetworkError) {
          setFormError('Cannot reach Vibe Music backend. Check your connection and try again.');
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Sign in failed unexpectedly. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div class="motion-fade-in mx-auto flex w-full max-w-sm flex-col gap-6 pt-2 sm:pt-8">
      <div class="flex flex-col items-start gap-3">
        <BrandMark class="h-11 w-11" />
        <div class="flex flex-col gap-1">
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
          >
            Sign in to Vibe Music
          </h1>
          <p class="text-sm text-[var(--color-text-muted)]">
            Private family audio library powered by your self-hosted server.
          </p>
        </div>
      </div>

      <Show when={formError()}>
        {(msg) => (
          <div
            role="alert"
            class="flex items-start gap-2.5 rounded-xl border border-[var(--color-status-error-fg)]/30 bg-[var(--color-status-error-bg)] px-4 py-3 text-sm text-[var(--color-status-error-fg)]"
          >
            <AlertTriangleIcon class="mt-0.5 h-4 w-4 shrink-0" />
            <span>{msg()}</span>
          </div>
        )}
      </Show>

      <form
        method="post"
        action="/api/v1/auth/login"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        class="flex flex-col gap-5"
      >
        <div class="flex flex-col gap-1.5">
          <label for="username" class="text-sm font-medium text-[var(--color-text)]">
            Username
          </label>
          <input
            id="username"
            name="username"
            type="text"
            autocomplete="username"
            autocapitalize="none"
            autocorrect="off"
            spellcheck={false}
            enterkeyhint="next"
            required
            aria-invalid={userError() ? 'true' : 'false'}
            aria-describedby={userError() ? 'username-error' : undefined}
            value={username()}
            onInput={(e) => {
              setUsername(e.currentTarget.value);
              if (formError()) setFormError(null);
            }}
            onBlur={() => setUserTouched(true)}
            class={`form-input ${userError() ? 'field-invalid' : ''}`}
          />
          <Show when={userError()}>
            {(msg) => (
              <p id="username-error" class="text-xs font-medium text-[var(--color-status-error-fg)]">
                {msg()}
              </p>
            )}
          </Show>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="current-password" class="text-sm font-medium text-[var(--color-text)]">
              Password
            </label>
            <button
              type="button"
              aria-pressed={showPassword()}
              aria-label={showPassword() ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((prev) => !prev)}
              class="touch-target inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text)]"
            >
              <Show when={showPassword()} fallback={<EyeIcon class="h-4 w-4" />}>
                <EyeOffIcon class="h-4 w-4" />
              </Show>
              <span>{showPassword() ? 'Hide' : 'Show'}</span>
            </button>
          </div>
          <input
            id="current-password"
            name="password"
            type={showPassword() ? 'text' : 'password'}
            autocomplete="current-password"
            enterkeyhint="done"
            required
            aria-invalid={passError() ? 'true' : 'false'}
            aria-describedby={passError() ? 'password-error' : undefined}
            value={password()}
            onInput={(e) => {
              setPassword(e.currentTarget.value);
              if (formError()) setFormError(null);
            }}
            onBlur={() => setPassTouched(true)}
            class={`form-input ${passError() ? 'field-invalid' : ''}`}
          />
          <Show when={passError()}>
            {(msg) => (
              <p id="password-error" class="text-xs font-medium text-[var(--color-status-error-fg)]">
                {msg()}
              </p>
            )}
          </Show>
        </div>

        <Button
          type="submit"
          variant="primary"
          disabled={submitting()}
          class="min-h-12 w-full text-sm font-semibold"
        >
          {submitting() ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <p class="text-xs leading-relaxed text-[var(--color-text-muted)]">
        Public registration is disabled. The server owner provisions the initial admin
        account via <code class="font-mono">bootstrap-admin</code> on the host CLI.
      </p>
    </div>
  );
}
