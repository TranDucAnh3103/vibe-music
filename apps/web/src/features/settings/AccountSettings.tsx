import { A } from '@solidjs/router';
import { t } from '../../lib/i18n';
import { For, Show, createSignal, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { ActivityIcon, ShieldIcon } from '../../components/Icons';
import { SkeletonCardRows } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { formatRelativeTime } from '../../lib/format';
import { useAuth } from '../auth/authContext';
import { PasswordField, validNewPassword } from './PasswordField';
import { SettingsFeedback, SettingsPanel, type SettingsNotice } from './SettingsPanel';
import { changeOwnPassword, fetchSessions, revokeSession, type ActiveSession } from './settingsApi';

export function AccountSettings() {
  const auth = useAuth();
  const [passwordBusy, setPasswordBusy] = createSignal(false);
  const [passwordNotice, setPasswordNotice] = createSignal<SettingsNotice>();
  const [sessions, setSessions] = createSignal<ActiveSession[]>();
  const [sessionsLoading, setSessionsLoading] = createSignal(false);
  const [sessionsNotice, setSessionsNotice] = createSignal<SettingsNotice>();
  const [revoking, setRevoking] = createSignal<string>();

  const loadSessions = async () => {
    if (sessionsLoading()) return;
    setSessionsLoading(true);
    setSessionsNotice(undefined);
    try {
      const items = await fetchSessions();
      setSessions([...items].sort((a, b) =>
        Number(b.current) - Number(a.current) || b.last_seen_at.localeCompare(a.last_seen_at),
      ));
    } catch (error) {
      setSessionsNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not load active sessions.',
      });
    } finally {
      setSessionsLoading(false);
    }
  };

  onMount(() => void loadSessions());

  const submitPassword = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || passwordBusy()) return;

    const form = event.currentTarget;
    // Read the actual form so password-manager autofill works without input events.
    const values = new FormData(form);
    const current = String(values.get('current-password') ?? '');
    const next = String(values.get('new-password') ?? '');
    if (!validNewPassword(next)) {
      setPasswordNotice({ tone: 'error', text: 'The new password must be 12–128 bytes long.' });
      form.querySelector<HTMLInputElement>('#new-pw')?.focus();
      return;
    }
    if (next !== values.get('confirm-password')) {
      setPasswordNotice({ tone: 'error', text: 'The new passwords do not match.' });
      form.querySelector<HTMLInputElement>('#confirm-pw')?.focus();
      return;
    }

    setPasswordBusy(true);
    setPasswordNotice(undefined);
    try {
      await changeOwnPassword(current, next, csrf);
      // Explicit value reset also clears fields a browser autofilled.
      form.reset();
      setPasswordNotice({ tone: 'ok', text: 'Password updated. Other sessions have been signed out.' });
      await loadSessions();
    } catch (error) {
      setPasswordNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not update your password.',
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const signOutSession = async (session: ActiveSession) => {
    const csrf = auth.csrfToken();
    if (!csrf || session.current || revoking()) return;
    setRevoking(session.id);
    setSessionsNotice(undefined);
    try {
      await revokeSession(session.id, csrf);
      setSessions((previous) => previous?.filter(({ id }) => id !== session.id));
      setSessionsNotice({ tone: 'ok', text: 'Session signed out.' });
    } catch (error) {
      setSessionsNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not sign out that session.',
      });
    } finally {
      setRevoking(undefined);
    }
  };

  return (
    <>
      <SettingsPanel
        id="settings-account"
        title={t('uiAccountSecurity')}
        description={t('uiManageThePasswordForYourVibeMusicAccount')}
        icon={<ShieldIcon class="size-5" />}
      >
        <form autocomplete="on" onSubmit={submitPassword}>
          <fieldset disabled={passwordBusy()} class="flex min-w-0 flex-col gap-4">
            <div class="grid min-w-0 gap-3 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/45 p-3 @min-[32rem]:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]:items-end">
              <div class="flex min-w-0 flex-col gap-1.5">
                <label for="settings-username" class="text-sm font-medium text-[var(--color-text)]">{t('username')}</label>
                <input
                  id="settings-username"
                  name="username"
                  autocomplete="username"
                  value={auth.user()?.username ?? ''}
                  readOnly
                  class="form-input w-full"
                />
              </div>
              <div class="flex min-h-11 items-center gap-2 px-1">
                <span class="text-sm text-[var(--color-text-muted)]">{t('uiRole')}</span>
                <StatusBadge tone="neutral" label={auth.user()?.role === 'admin' ? t('uiAdministrator') : t('uiMember')} />
              </div>
            </div>
            <h3 class="text-sm font-semibold text-[var(--color-text)]">{t('changePassword')}</h3>
            <div class="grid gap-4 @min-[38rem]:grid-cols-2">
              <PasswordField
                id="cur-pw" name="current-password" label={t('uiCurrentPassword')} autocomplete="current-password"
                hint={t('savedPasswordHint')}
              />
              <PasswordField
                id="new-pw" name="new-password" label={t('newPassword')} autocomplete="new-password"
                hint={t('passwordHint')}
              />
              <PasswordField
                id="confirm-pw" name="confirm-password" label={t('uiConfirmNewPassword')} autocomplete="new-password"
              />
            </div>
            <Show when={passwordNotice()}>{(notice) => <SettingsFeedback {...notice()} />}</Show>
            <div>
              <Button type="submit" variant="primary">
                {t(passwordBusy() ? 'working' : 'uiUpdatePassword')}
              </Button>
              <A href="/login?recover=1" class="ml-3 inline-flex min-h-10 items-center rounded-full px-2 text-sm font-medium text-[var(--color-accent)]">{t('forgotPassword')}</A>
            </div>
          </fieldset>
        </form>
      </SettingsPanel>

      <SettingsPanel
        id="settings-sessions"
        title={t('uiActiveSessions')}
        description={t('uiReviewWhereYourAccountIsSignedIn')}
        icon={<ActivityIcon class="size-5" />}
        action={<Button size="sm" disabled={sessionsLoading() || !!revoking()} onClick={() => void loadSessions()}>
          {sessionsLoading() ? t('uiRefreshing') : t('uiRefreshSessions')}
        </Button>}
      >
        <Show when={sessionsNotice()}>{(notice) => <SettingsFeedback {...notice()} />}</Show>
        <Show when={sessions()} fallback={
          <Show when={sessionsLoading()}><SkeletonCardRows label={t('uiLoadingSessions')} rows={2} withThumb={false} /></Show>
        }>
          {(items) => (
            <ul class="divide-y divide-[var(--color-glass-border)]/70">
              <For each={items()} fallback={<li class="py-2 text-sm text-[var(--color-text-muted)]">{t('uiNoActiveSessions')}</li>}>
                {(session) => (
                  <li class="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div class="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--color-text)]">
                        <span>{session.current ? t('uiThisDevice') : t('uiOtherDevice')}</span>
                        <Show when={session.current}><StatusBadge tone="ok" label={t('uiCurrent')} /></Show>
                      </div>
                      <p class="mt-1 text-xs text-[var(--color-text-muted)]">
                        {t('uiLastSeen')} {formatRelativeTime(session.last_seen_at)} {t('uiCreated2')} {formatRelativeTime(session.created_at)}
                      </p>
                    </div>
                    <Show when={!session.current}>
                      <Button size="sm" variant="ghost" disabled={sessionsLoading() || !!revoking()} onClick={() => void signOutSession(session)}>
                        {revoking() === session.id ? t('uiSigningOut') : t('uiSignOutSession')}
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </SettingsPanel>
    </>
  );
}
