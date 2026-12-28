import { For, Show, createSignal, onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { formatRelativeTime } from '../../lib/format';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { ThemeToggle } from '../../components/ThemeToggle';
import { ActivityIcon, PlusIcon, RefreshIcon, ShieldIcon, UsersIcon } from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import {
  changeOwnPassword,
  createAdminUser,
  fetchAdminUsers,
  fetchLibraryScanStatus,
  fetchSessions,
  resetAdminUserPassword,
  revokeSession,
  setAdminUserDisabled,
  startLibraryScan,
  type ActiveSession,
  type ManagedUser,
  type ScanStatus,
} from './settingsApi';

export function SettingsPage() {
  const auth = useAuth();
  const isAdmin = () => auth.user()?.role === 'admin';

  const [sessions, setSessions] = createSignal<ActiveSession[]>([]);
  const [users, setUsers] = createSignal<ManagedUser[]>([]);
  const [scanStatus, setScanStatus] = createSignal<ScanStatus | null>(null);
  const [scanMsg, setScanMsg] = createSignal<string | null>(null);

  const [curPass, setCurPass] = createSignal('');
  const [newPass, setNewPass] = createSignal('');
  const [pwStatus, setPwStatus] = createSignal<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pwBusy, setPwBusy] = createSignal(false);

  const [createOpen, setCreateOpen] = createSignal(false);
  const [newUsername, setNewUsername] = createSignal('');
  const [newUserPass, setNewUserPass] = createSignal('');
  const [newUserRole, setNewUserRole] = createSignal<'member' | 'admin'>('member');
  const [adminErr, setAdminErr] = createSignal<string | null>(null);

  const [resetTarget, setResetTarget] = createSignal<ManagedUser | null>(null);
  const [resetPass, setResetPass] = createSignal('');

  const loadSessions = async () => {
    try {
      setSessions(await fetchSessions());
    } catch {
      // Keep page stable.
    }
  };

  const loadAdmin = async () => {
    if (!isAdmin()) return;
    try {
      const [u, s] = await Promise.all([
        fetchAdminUsers(),
        fetchLibraryScanStatus().catch(() => null),
      ]);
      setUsers(u);
      setScanStatus(s);
    } catch (err) {
      if (err instanceof ApiError) setAdminErr(err.message);
    }
  };

  onMount(() => {
    document.title = 'Settings | Vibe Music';
    void loadSessions();
    void loadAdmin();
  });

  const handleChangePassword = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf) return;
    setPwBusy(true);
    setPwStatus(null);
    try {
      await changeOwnPassword(curPass(), newPass(), csrf);
      setCurPass('');
      setNewPass('');
      setPwStatus({ tone: 'ok', text: 'Password updated. Other active sessions have been signed out.' });
      await loadSessions();
    } catch (err) {
      setPwStatus({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to update password.',
      });
    } finally {
      setPwBusy(false);
    }
  };

  const handleRevoke = async (id: string) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    await revokeSession(id, csrf);
    await loadSessions();
  };

  const handleStartScan = async () => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    setScanMsg(null);
    try {
      const st = await startLibraryScan(csrf);
      setScanStatus(st);
      setScanMsg(st.scanning ? 'Library scan started.' : `Scan complete (${st.count} items).`);
    } catch (err) {
      setScanMsg(err instanceof Error ? err.message : 'Failed to start library scan.');
    }
  };

  const handleCreateUser = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf) return;
    setAdminErr(null);
    try {
      await createAdminUser(newUsername().trim(), newUserPass(), newUserRole(), csrf);
      setNewUsername('');
      setNewUserPass('');
      setNewUserRole('member');
      setCreateOpen(false);
      await loadAdmin();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const handleToggleDisable = async (u: ManagedUser) => {
    const csrf = auth.csrfToken();
    if (!csrf) return;
    setAdminErr(null);
    try {
      await setAdminUserDisabled(u.id, !u.disabled, csrf);
      await loadAdmin();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Failed to update account.');
    }
  };

  const handleResetPassword = async (e: SubmitEvent) => {
    e.preventDefault();
    const target = resetTarget();
    const csrf = auth.csrfToken();
    if (!target || !csrf) return;
    setAdminErr(null);
    try {
      await resetAdminUserPassword(target.id, resetPass(), csrf);
      setResetPass('');
      setResetTarget(null);
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Failed to reset password.');
    }
  };

  return (
    <div class="motion-fade-in flex flex-col gap-8">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
        >
          Settings
        </h1>
        <A
          href="/health"
          class="touch-target inline-flex min-h-10 items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]"
        >
          <ActivityIcon class="h-4 w-4" />
          <span>System Health</span>
        </A>
      </div>

      {/* Appearance */}
      <section class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div>
          <h2 class="text-base font-semibold text-[var(--color-text)]">Appearance</h2>
          <p class="text-sm text-[var(--color-text-muted)]">
            Switch between light and dark themes. Stored locally on this device.
          </p>
        </div>
        <ThemeToggle />
      </section>

      {/* Change Password */}
      <section class="flex flex-col gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div class="flex items-center gap-2">
          <ShieldIcon class="h-5 w-5 text-[var(--color-accent)]" />
          <h2 class="text-base font-semibold text-[var(--color-text)]">Change Password</h2>
        </div>

        <Show when={pwStatus()}>
          {(st) => (
            <p
              role={st().tone === 'error' ? 'alert' : 'status'}
              class={`rounded-lg px-3 py-2 text-sm ${
                st().tone === 'error'
                  ? 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)]'
                  : 'bg-[var(--color-status-ok-bg)] text-[var(--color-status-ok-fg)]'
              }`}
            >
              {st().text}
            </p>
          )}
        </Show>

        <form onSubmit={(e) => void handleChangePassword(e)} class="grid gap-4 sm:grid-cols-2">
          <div class="flex flex-col gap-1.5">
            <label for="cur-pw" class="text-sm font-medium text-[var(--color-text)]">
              Current password
            </label>
            <input
              id="cur-pw"
              type="password"
              autocomplete="current-password"
              required
              value={curPass()}
              onInput={(e) => setCurPass(e.currentTarget.value)}
              class="form-input"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="new-pw" class="text-sm font-medium text-[var(--color-text)]">
              New password (12–128 chars)
            </label>
            <input
              id="new-pw"
              type="password"
              autocomplete="new-password"
              required
              minlength={12}
              maxlength={128}
              value={newPass()}
              onInput={(e) => setNewPass(e.currentTarget.value)}
              class="form-input"
            />
          </div>
          <div class="sm:col-span-2">
            <Button type="submit" variant="primary" disabled={pwBusy()}>
              Update password
            </Button>
          </div>
        </form>
      </section>

      {/* Active Sessions */}
      <section class="flex flex-col gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <h2 class="text-base font-semibold text-[var(--color-text)]">Active Sessions</h2>
        <ul class="divide-y divide-[var(--color-border)]">
          <For each={sessions()}>
            {(s) => (
              <li class="flex flex-wrap items-center justify-between gap-3 py-3">
                <div class="text-sm">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-[var(--color-text)]">
                      {s.current ? 'This device' : 'Active session'}
                    </span>
                    <Show when={s.current}>
                      <StatusBadge tone="ok" label="Current" />
                    </Show>
                  </div>
                  <p class="text-xs text-[var(--color-text-muted)]">
                    Last seen {formatRelativeTime(s.last_seen_at)} &middot; Created {formatRelativeTime(s.created_at)}
                  </p>
                </div>
                <Show when={!s.current}>
                  <Button variant="ghost" onClick={() => void handleRevoke(s.id)}>
                    Revoke
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>

      {/* Admin Console */}
      <Show when={isAdmin()}>
        <section class="flex flex-col gap-6 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4">
            <div class="flex items-center gap-2">
              <UsersIcon class="h-5 w-5 text-[var(--color-accent)]" />
              <h2 class="text-base font-semibold text-[var(--color-text)]">Family &amp; Library Admin</h2>
            </div>
            <div class="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void handleStartScan()}>
                <RefreshIcon class="h-4 w-4" />
                <span>Scan library</span>
              </Button>
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <PlusIcon class="h-4 w-4" />
                <span>Add user</span>
              </Button>
            </div>
          </div>

          <Show when={scanStatus() || scanMsg()}>
            <div class="flex flex-wrap items-center gap-2 text-sm text-[var(--color-text-muted)]">
              <Show when={scanStatus()}>
                {(st) => (
                  <StatusBadge
                    tone={st().scanning ? 'warn' : 'ok'}
                    label={st().scanning ? 'Scanning' : `${st().count} indexed`}
                  />
                )}
              </Show>
              <Show when={scanMsg()}>
                {(msg) => <span>{msg()}</span>}
              </Show>
            </div>
          </Show>

          <Show when={adminErr()}>
            {(msg) => (
              <p role="alert" class="rounded-lg bg-[var(--color-status-error-bg)] px-3 py-2 text-sm text-[var(--color-status-error-fg)]">
                {msg()}
              </p>
            )}
          </Show>

          <ul class="divide-y divide-[var(--color-border)]">
            <For each={users()}>
              {(u) => (
                <li class="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div class="flex items-center gap-2">
                      <span class="font-medium text-[var(--color-text)]">{u.username}</span>
                      <StatusBadge tone={u.disabled ? 'error' : 'ok'} label={u.disabled ? 'Disabled' : u.role} />
                    </div>
                  </div>
                  <div class="flex items-center gap-2">
                    <Button variant="ghost" onClick={() => setResetTarget(u)}>
                      Reset password
                    </Button>
                    <Show when={u.id !== auth.user()?.id}>
                      <Button variant="secondary" onClick={() => void handleToggleDisable(u)}>
                        {u.disabled ? 'Enable' : 'Disable'}
                      </Button>
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>

      <ModalDialog open={createOpen()} title="Add family account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={(e) => void handleCreateUser(e)} class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label for="new-u-name" class="text-sm font-medium text-[var(--color-text)]">Username</label>
            <input
              id="new-u-name"
              type="text"
              required
              autofocus
              minlength={3}
              maxlength={32}
              value={newUsername()}
              onInput={(e) => setNewUsername(e.currentTarget.value)}
              class="form-input"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="new-u-pw" class="text-sm font-medium text-[var(--color-text)]">Temporary password (12+ chars)</label>
            <input
              id="new-u-pw"
              type="password"
              required
              minlength={12}
              maxlength={128}
              value={newUserPass()}
              onInput={(e) => setNewUserPass(e.currentTarget.value)}
              class="form-input"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="new-u-role" class="text-sm font-medium text-[var(--color-text)]">Role</label>
            <select
              id="new-u-role"
              value={newUserRole()}
              onChange={(e) => setNewUserRole(e.currentTarget.value === 'admin' ? 'admin' : 'member')}
              class="form-input"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary">Create account</Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={resetTarget() !== null}
        title={`Reset password for ${resetTarget()?.username ?? ''}`}
        onClose={() => {
          setResetPass('');
          setResetTarget(null);
        }}
      >
        <form onSubmit={(e) => void handleResetPassword(e)} class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label for="rst-pw" class="text-sm font-medium text-[var(--color-text)]">New password (12+ chars)</label>
            <input
              id="rst-pw"
              type="password"
              required
              autofocus
              minlength={12}
              maxlength={128}
              value={resetPass()}
              onInput={(e) => setResetPass(e.currentTarget.value)}
              class="form-input"
            />
          </div>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setResetTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary">Reset password</Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
