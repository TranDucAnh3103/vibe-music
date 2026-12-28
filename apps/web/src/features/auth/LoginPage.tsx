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
    <div class="motion-fade-in mx-auto my-auto flex w-full max-w-md flex-col py-4 sm:py-8">
      <div class="glass-floating flex flex-col gap-6 rounded-3xl p-7 sm:p-9">
        <div class="flex flex-col items-start gap-4">
          <BrandMark class="h-12 w-12" />
          <div class="flex flex-col gap-1.5">
            <h1
              id="main-heading"
              tabindex="-1"
              class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-[1.75rem]"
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
              class="flex items-start gap-2.5 rounded-2xl border border-[var(--color-status-error-fg)]/28 bg-[var(--color-status-error-bg)] px-4 py-3 text-sm text-[var(--color-status-error-fg)]"
            >
              <AlertTriangleIcon class="mt-0.5 h-4 w-4 shrink-0" />
              <span>{msg()}</span>
            </div>
          )}
        </Show>

        <form noValidate onSubmit={(e) => void handleSubmit(e)} class="flex flex-col gap-5">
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
              spellcheck={false}
              enterkeyhint="next"
              required
              value={username()}
              onInput={(e) => setUsername(e.currentTarget.value)}
              onBlur={() => setUserTouched(true)}
              aria-invalid={userError() ? 'true' : 'false'}
              aria-describedby={userError() ? 'username-error' : undefined}
              class={`form-input ${userError() ? 'field-invalid' : ''}`}
            />
            <Show when={userError()}>
              {(err) => (
                <p id="username-error" class="text-xs font-medium text-[var(--color-status-error-fg)]">
                  {err()}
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
                class="touch-target inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-glass-subtle)] hover:text-[var(--color-text)]"
              >
                <Show when={showPassword()} fallback={<EyeIcon class="h-3.5 w-3.5" />}>
                  <EyeOffIcon class="h-3.5 w-3.5" />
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
              value={password()}
              onInput={(e) => setPassword(e.currentTarget.value)}
              onBlur={() => setPassTouched(true)}
              aria-invalid={passError() ? 'true' : 'false'}
              aria-describedby={passError() ? 'password-error' : undefined}
              class={`form-input ${passError() ? 'field-invalid' : ''}`}
            />
            <Show when={passError()}>
              {(err) => (
                <p id="password-error" class="text-xs font-medium text-[var(--color-status-error-fg)]">
                  {err()}
                </p>
              )}
            </Show>
          </div>

          <Button type="submit" variant="primary" disabled={submitting()} class="mt-1 min-h-12 w-full">
            {submitting() ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <p class="text-xs leading-relaxed text-[var(--color-text-muted)]">
          Public registration is disabled. The server owner provisions the initial
          admin account via <code class="font-mono text-[11px]">bootstrap-admin</code> on the host CLI.
        </p>
      </div>
    </div>
  );
}
