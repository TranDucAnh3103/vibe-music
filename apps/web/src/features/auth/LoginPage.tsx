import { Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { A, useLocation, useNavigate } from '@solidjs/router';
import { ApiError, apiJson } from '../../lib/http';
import { language, t, type Message } from '../../lib/i18n';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/Button';
import { AlertTriangleIcon, ClockIcon } from '../../components/Icons';
import { LanguageControl } from '../../components/LanguageControl';
import { PasswordField, validNewPassword } from '../settings/PasswordField';
import { confirmReset, requestRegistration, requestReset } from './authApi';
import { useAuth } from './authContext';

const DEFAULT_RESEND_SECONDS = 60;
const DEFAULT_CODE_TTL_SECONDS = 600;
const DEFAULT_LOCK_SECONDS = 900;

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

type Step = 'signIn' | 'verify' | 'resetRequest' | 'resetConfirm' | 'registerRequest' | 'registerConfirm';

const messages: Partial<Record<string, Message>> = {
  INVALID_CREDENTIALS: 'badCredentials',
  OTP_INVALID: 'badCode',
  OTP_LOCKED: 'lockedCode',
  OTP_RECENTLY_SENT: 'recentCode',
  MAIL_UNAVAILABLE: 'mailUnavailable',
  WEAK_PASSWORD: 'passwordHint',
  AUTH_BUSY: 'rateLimited',
  INVALID_EMAIL: 'invalidEmail',
  INVALID_USERNAME: 'registerUsernameHint',
  USER_EXISTS: 'usernameTaken',
  REGISTRATION_UNAVAILABLE: 'registrationUnavailable',
};

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const recoveryLink = () => new URLSearchParams(location.search).get('recover') === '1';
  const initialStep = (): Step => location.pathname === '/register' ? 'registerRequest' : recoveryLink() ? 'resetRequest' : 'signIn';
  const [step, setStep] = createSignal<Step>(initialStep());
  const [email, setEmail] = createSignal('');
  const [passwordError, setPasswordError] = createSignal(false);
  const [passwordSize, setPasswordSize] = createSignal(0);
  const [username, setUsername] = createSignal('');
  const [challenge, setChallenge] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal<Message>();
  const [status, setStatus] = createSignal<Message>();
  const [resendUntil, setResendUntil] = createSignal(0);
  const [codeExpiresUntil, setCodeExpiresUntil] = createSignal(0);
  const [lockUntil, setLockUntil] = createSignal(0);
  const [rateLimitUntil, setRateLimitUntil] = createSignal(0);
  const [nowMs, setNowMs] = createSignal(Date.now());

  const secondsLeft = (until: number) => Math.max(0, Math.ceil((until - nowMs()) / 1000));
  const resendRemaining = createMemo(() => secondsLeft(resendUntil()));
  const codeExpiryRemaining = createMemo(() => secondsLeft(codeExpiresUntil()));
  const lockRemaining = createMemo(() => secondsLeft(lockUntil()));
  const rateLimitRemaining = createMemo(() => secondsLeft(rateLimitUntil()));
  const hasActiveCountdown = createMemo(
    () =>
      resendRemaining() > 0 ||
      codeExpiryRemaining() > 0 ||
      lockRemaining() > 0 ||
      rateLimitRemaining() > 0,
  );

  // Tick once per second strictly while at least one countdown is active.
  createEffect(() => {
    if (!hasActiveCountdown()) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    onCleanup(() => window.clearInterval(id));
  });

  function startCodeTimers(resendSec = DEFAULT_RESEND_SECONDS, ttlSec = DEFAULT_CODE_TTL_SECONDS) {
    const base = Date.now();
    setNowMs(base);
    setResendUntil(base + Math.max(1, resendSec) * 1000);
    setCodeExpiresUntil(base + Math.max(1, ttlSec) * 1000);
  }

  function startCooldown(setter: (v: number) => void, seconds: number) {
    const base = Date.now();
    setNowMs(base);
    setter(base + Math.max(1, seconds) * 1000);
  }

  const title = () => {
    if (step() === 'signIn') return t('signInTitle');
    if (step() === 'verify') return t('verifyTitle');
    if (step() === 'registerRequest' || step() === 'registerConfirm') return t('registerTitle');
    return t('resetTitle');
  };

  createEffect(() => {
    document.title = step() === 'signIn' ? title() : `${title()} | Vibe Music`;
  });
  createEffect(() => {
    const recovering = recoveryLink() && (step() === 'resetRequest' || step() === 'resetConfirm');
    if (auth.status() === 'authenticated' && !recovering) navigate('/', { replace: true });
  });

  function changeStep(next: Step) {
    setStep(next);
    setError(undefined);
    setStatus(undefined);
    setPasswordError(false);
    setPasswordSize(0);
    if (next !== 'verify' && next !== 'registerConfirm') setChallenge('');
    queueMicrotask(() => document.getElementById('auth-form')?.querySelector('input')?.focus());
  }

  createEffect(() => changeStep(initialStep()));

  const registration = () => step() === 'registerRequest' || step() === 'registerConfirm';
  const newPassword = () => step() === 'resetConfirm' || step() === 'registerConfirm';
  const isCodeStep = () => step() === 'verify' || step() === 'resetConfirm' || step() === 'registerConfirm';
  const isSendMailStep = () => step() === 'resetRequest' || step() === 'registerRequest';
  const isSubmitBlockedByCooldown = () =>
    (isSendMailStep() && resendRemaining() > 0) ||
    lockRemaining() > 0 ||
    rateLimitRemaining() > 0;

  function trackNewPassword(value: string) {
    setPasswordSize(new TextEncoder().encode(value).length);
    if (validNewPassword(value)) setPasswordError(false);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting() || !(event.currentTarget instanceof HTMLFormElement)) return;
    const data = new FormData(event.currentTarget);
    const identifier = String(data.get('username') ?? username()).trim();
    setUsername(identifier);
    const password = String(data.get('password') ?? '');
    const code = String(data.get('code') ?? '');
    if (newPassword() && !validNewPassword(password)) {
      setError(undefined);
      trackNewPassword(password);
      setPasswordError(true);
      document.getElementById('new-password')?.focus();
      return;
    }
    setError(undefined);
    setSubmitting(true);
    try {
      switch (step()) {
        case 'signIn': {
          const id = await auth.login(identifier, password, language());
          if (id) {
            setChallenge(id);
            startCodeTimers();
            changeStep('verify');
          }
          break;
        }
        case 'verify':
          await auth.verify(challenge(), code);
          break;
        case 'resetRequest': {
          const timing = await requestReset(identifier, language());
          startCodeTimers(timing?.resend_after_seconds, timing?.expires_in_seconds);
          changeStep('resetConfirm');
          setStatus('resetSent');
          break;
        }
        case 'registerRequest': {
          const address = String(data.get('email') ?? '').trim();
          const result = await requestRegistration(address, language());
          setEmail(address);
          setChallenge(result.challenge_id);
          startCodeTimers(result.resend_after_seconds, result.expires_in_seconds);
          changeStep('registerConfirm');
          break;
        }
        case 'registerConfirm':
          await apiJson('/api/v1/auth/register/confirm', {
            method: 'POST', body: { challenge_id: challenge(), code, username: identifier, password },
          });
          await auth.refresh();
          break;
        case 'resetConfirm':
          await confirmReset(identifier, code, password);
          if (auth.status() === 'authenticated') await auth.refresh();
          changeStep('signIn');
          setStatus('resetFinished');
          break;
      }
    } catch (err) {
      if (newPassword() && err instanceof ApiError && err.code === 'WEAK_PASSWORD') {
        setPasswordError(true);
        document.getElementById('new-password')?.focus();
        return;
      }
      if (err instanceof ApiError) {
        if (err.code === 'OTP_RECENTLY_SENT') {
          startCooldown(setResendUntil, err.retryAfterSeconds ?? DEFAULT_RESEND_SECONDS);
        } else if (err.code === 'OTP_LOCKED') {
          startCooldown(setLockUntil, err.retryAfterSeconds ?? DEFAULT_LOCK_SECONDS);
        } else if (err.status === 429 || err.code === 'AUTH_BUSY') {
          startCooldown(setRateLimitUntil, err.retryAfterSeconds ?? 15);
        }
      }
      setError(err instanceof ApiError
        ? messages[err.code] ?? (err.isNetworkError ? 'networkError' : err.status === 429 ? 'rateLimited' : 'authError')
        : 'authError');
    } finally {
      setSubmitting(false);
    }
  }

  const description = () => step() === 'signIn' ? t('signInDescription')
    : step() === 'verify' ? t('verifyDescription') : step() === 'resetRequest' ? t('resetGuide') :
    step() === 'registerRequest' ? t('registerGuide') : step() === 'registerConfirm' ? t('registerCodeGuide') : undefined;
  const submitLabel = () => {
    if (submitting()) return isSendMailStep() ? t('authSendingEmail') : t('working');
    if (lockRemaining() > 0 && isCodeStep()) {
      return t('authLockedCountdown', [formatCountdown(lockRemaining())]);
    }
    if (rateLimitRemaining() > 0) {
      return t('authRateLimitCountdown', [formatCountdown(rateLimitRemaining())]);
    }
    if (isSendMailStep() && resendRemaining() > 0) {
      return t('authSendCooldown', [formatCountdown(resendRemaining())]);
    }
    switch (step()) {
      case 'signIn': return t('signIn');
      case 'verify': return t('verify');
      case 'resetRequest': return t('requestReset');
      case 'resetConfirm': return t('save');
      case 'registerRequest': return t('registerSend');
      case 'registerConfirm': return t('registerTitle');
    }
  };
  const liveAlertText = () => {
    const code = error();
    if (!code) return '';
    if (code === 'lockedCode' && lockRemaining() > 0) {
      return t('authLockedCountdown', [formatCountdown(lockRemaining())]);
    }
    if (code === 'recentCode' && resendRemaining() > 0) {
      return t('authRecentCountdown', [formatCountdown(resendRemaining())]);
    }
    if (code === 'rateLimited' && rateLimitRemaining() > 0) {
      return t('authRateLimitCountdown', [formatCountdown(rateLimitRemaining())]);
    }
    return t(code);
  };

  return (
    <div class="motion-fade-in mx-auto my-auto w-full max-w-[30rem]">
      <section aria-labelledby="main-heading" class="glass-floating relative grid gap-5 overflow-hidden rounded-[1.75rem] p-5 sm:gap-6 sm:p-8">
        <div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-[var(--color-accent)] to-transparent" />
        <div class="flex items-center justify-between gap-3">
          <BrandMark withWordmark class="size-9 shrink-0 sm:size-11" />
          <LanguageControl compact />
        </div>
        <div>
          <h1 id="main-heading" tabindex="-1" class="text-2xl font-semibold tracking-tight text-[var(--color-text)]">{title()}</h1>
          <Show when={description()}>
            <p class="mt-1.5 text-sm text-[var(--color-text-muted)]">{description()}</p>
          </Show>
        </div>
        <Show when={error()}>
          <div role="alert" class="flex items-start gap-2 rounded-2xl bg-[var(--color-status-error-bg)] p-3 text-sm tabular-nums text-[var(--color-status-error-fg)]">
            <AlertTriangleIcon class="mt-0.5 size-4 shrink-0" />
            <span>{liveAlertText()}</span>
          </div>
        </Show>
        <Show when={status()}>{(message) => (
          <p role="status" class="text-sm text-[var(--color-text-muted)]">{t(message())}</p>
        )}</Show>
        <form id="auth-form" onSubmit={(event) => void submit(event)} class="flex flex-col gap-5">
          <Show when={step() === 'signIn' || step() === 'resetRequest'}>
            <label class="flex flex-col gap-1.5 text-sm font-medium">
              {t('accountIdentifier')}
              <input name="username" autocomplete="username" autocapitalize="none" spellcheck={false}
                required maxlength={254} class="form-input" value={username()}
                onInput={(event) => setUsername(event.currentTarget.value)} />
            </label>
          </Show>
          <Show when={step() === 'registerRequest'}>
            <label class="flex flex-col gap-1.5 text-sm font-medium">
              {t('emailAddress')}
              <input name="email" type="email" autocomplete="email" required maxlength={254}
                class="form-input" value={email()} />
            </label>
          </Show>
          <Show when={step() === 'registerConfirm'}>
            <div class="flex flex-col gap-1.5 text-sm font-medium">
              <label for="register-username">{t('username')}</label>
              <input id="register-username" name="username" autocomplete="username" autocapitalize="none" spellcheck={false}
                required minlength={3} maxlength={32} pattern="[a-zA-Z0-9._\-]{3,32}"
                class="form-input" aria-describedby="register-username-hint" />
              <span id="register-username-hint" class="text-xs text-[var(--color-text-muted)]">{t('registerUsernameHint')}</span>
            </div>
          </Show>
          <Show when={step() === 'verify' || newPassword()}>
            <div class="flex flex-col gap-1.5">
              <label class="flex flex-col gap-1.5 text-sm font-medium">
                {t('code')}
                <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}"
                  maxlength={6} required class="form-input text-center text-lg font-semibold tabular-nums tracking-[0.45em]" />
              </label>
              <Show when={codeExpiresUntil() > 0}>
                <p
                  role="status"
                  class={`flex items-center gap-1.5 text-xs tabular-nums ${
                    codeExpiryRemaining() === 0
                      ? 'font-medium text-[var(--color-status-error-fg)]'
                      : codeExpiryRemaining() < 60
                        ? 'font-medium text-[var(--color-status-warn-fg)]'
                        : 'text-[var(--color-text-muted)]'
                  }`}
                >
                  <ClockIcon class="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {codeExpiryRemaining() > 0
                      ? t('authCodeExpiresIn', [formatCountdown(codeExpiryRemaining())])
                      : t('authCodeExpired')}
                  </span>
                </p>
              </Show>
            </div>
          </Show>
          <Switch>
            <Match when={step() === 'signIn'}>
              <PasswordField id="current-password" name="password" label={t('password')} autocomplete="current-password" />
            </Match>
            <Match when={newPassword()}>
              <PasswordField id="new-password" name="password" label={t('newPassword')} autocomplete="new-password" hint={passwordSize() > 0 ? `${passwordSize()} / 128 · ${t('passwordHint')}` : t('passwordHint')}
                error={passwordError() ? t(passwordSize() < 12 ? 'passwordTooShort' : 'passwordTooLong') : undefined} onInput={trackNewPassword} />
            </Match>
          </Switch>
          <Button type="submit" variant="primary" disabled={submitting() || isSubmitBlockedByCooldown()} class="mt-1 min-h-12 w-full tabular-nums">{submitLabel()}</Button>
        </form>
        <div class="mobile-control-row flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-glass-border)] pt-3">
          <Show when={registration()} fallback={
            <Show when={step() === 'signIn'} fallback={
              <Button size="sm" variant="ghost" disabled={submitting()} onClick={() => recoveryLink() && auth.status() === 'authenticated' ? navigate('/settings#settings-account') : changeStep('signIn')}>{t(recoveryLink() && auth.status() === 'authenticated' ? 'backToSettings' : 'backToSignIn')}</Button>
            }>
              <Button size="sm" variant="ghost" disabled={submitting()} onClick={() => changeStep('resetRequest')}>{t('forgotPassword')}</Button>
              <A href="/register" class="inline-flex min-h-10 items-center rounded-full px-3 text-sm font-semibold text-[var(--color-accent)] hover:bg-[var(--color-accent-soft)]">{t('registerTitle')}</A>
            </Show>
          }>
            <A href="/login" class="inline-flex min-h-10 items-center rounded-full px-3 text-sm font-semibold text-[var(--color-accent)] hover:bg-[var(--color-accent-soft)]">{t('backToSignIn')}</A>
            <Show when={step() === 'registerConfirm'}>
              <Button size="sm" variant="ghost" disabled={submitting() || resendRemaining() > 0} onClick={() => changeStep('registerRequest')} class="tabular-nums">
                {resendRemaining() > 0 ? t('authResendIn', [formatCountdown(resendRemaining())]) : t('resendCode')}
              </Button>
            </Show>
          </Show>
          <Show when={step() === 'resetConfirm'}>
            <Button size="sm" variant="ghost" disabled={submitting() || resendRemaining() > 0} onClick={() => changeStep('resetRequest')} class="tabular-nums">
              {resendRemaining() > 0 ? t('authResendIn', [formatCountdown(resendRemaining())]) : t('resendCode')}
            </Button>
          </Show>
        </div>
      </section>
    </div>
  );
}
