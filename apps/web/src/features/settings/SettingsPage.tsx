import { For, Show, createSignal, onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { formatRelativeTime } from '../../lib/format';
import { schemeOverride, setTheme, type SchemeOverride } from '../../lib/theme';
import { Button } from '../../components/Button';
import { ModalDialog } from '../../components/ModalDialog';
import { StatusBadge } from '../../components/StatusBadge';
import {
  ActivityIcon,
  FolderIcon,
  MoonIcon,
  PlusIcon,
  RefreshIcon,
  ShieldIcon,
  SunIcon,
  UsersIcon,
} from '../../components/Icons';
import { useAuth } from '../auth/authContext';
import {
  changeOwnPassword,
  createAdminUser,
  fetchAdminStorage,
  fetchAdminUsers,
  fetchLibraryScanStatus,
  fetchSessions,
  resetAdminUserPassword,
  revokeSession,
  setAdminUserDisabled,
  startLibraryScan,
  updateAdminStorage,
  type ActiveSession,
  type ManagedUser,
  type ScanStatus,
  type StorageStatus,
} from './settingsApi';

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;
const quotaPresetsGB = [10, 25, 50, 100, 250, 500, 1000] as const;

function formatStorageSize(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(bytes % GIB === 0 ? 0 : 2)} GB`;
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

const themeOptions: readonly { value: SchemeOverride; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: null, label: 'System' },
];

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

  const [storageStatus, setStorageStatus] = createSignal<StorageStatus | null>(null);
  const [vpsRootInput, setVpsRootInput] = createSignal('/srv/vibe-music');
  const [importSubInput, setImportSubInput] = createSignal('imports');
  const [quotaGBInput, setQuotaGBInput] = createSignal('10');
  const [maxUploadMBInput, setMaxUploadMBInput] = createSignal('64');
  const [storageBusy, setStorageBusy] = createSignal(false);
  const [storageMsg, setStorageMsg] = createSignal<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [envCopied, setEnvCopied] = createSignal(false);

  const applyStorageStatus = (st: StorageStatus) => {
    if (!st?.settings || !st?.usage || !st?.paths) return;
    setStorageStatus(st);
    setVpsRootInput(st.settings.vps_root_path);
    setImportSubInput(st.settings.import_subpath);
    setQuotaGBInput(String(Math.max(1, Math.round(st.settings.quota_bytes / GIB))));
    setMaxUploadMBInput(String(Math.max(1, Math.round(st.settings.max_upload_bytes / MIB))));
  };

  const loadStorage = async () => {
    if (!isAdmin()) return;
    try {
      const st = await fetchAdminStorage();
      applyStorageStatus(st);
    } catch (err) {
      if (err instanceof ApiError) {
        setStorageMsg({ tone: 'error', text: err.message });
      }
    }
  };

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
      const [u, s, st] = await Promise.all([
        fetchAdminUsers(),
        fetchLibraryScanStatus().catch(() => null),
        fetchAdminStorage().catch(() => null),
      ]);
      setUsers(u);
      setScanStatus(s);
      if (st) applyStorageStatus(st);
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
      setPwStatus({
        tone: 'ok',
        text: 'Password updated. Other active sessions have been signed out.',
      });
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

  const expandQuotaBy = (deltaGB: number) => {
    const current = Number.parseInt(quotaGBInput(), 10);
    const base = Number.isFinite(current) && current > 0 ? current : 10;
    const next = Math.min(10240, base + deltaGB);
    setQuotaGBInput(String(next));
  };

  const handleSaveStorage = async (e: SubmitEvent) => {
    e.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf) return;
    const quotaGB = Number.parseInt(quotaGBInput(), 10);
    const maxMB = Number.parseInt(maxUploadMBInput(), 10);
    if (!Number.isFinite(quotaGB) || quotaGB < 1 || quotaGB > 10240) {
      setStorageMsg({ tone: 'error', text: 'Storage quota must be between 1 GB and 10240 GB.' });
      return;
    }
    if (!Number.isFinite(maxMB) || maxMB < 1 || maxMB > 256) {
      setStorageMsg({ tone: 'error', text: 'Max upload size must be between 1 MB and 256 MB.' });
      return;
    }
    setStorageBusy(true);
    setStorageMsg(null);
    try {
      const updated = await updateAdminStorage(
        {
          vps_root_path: vpsRootInput().trim(),
          import_subpath: importSubInput().trim() || 'imports',
          quota_bytes: quotaGB * GIB,
          max_upload_bytes: maxMB * MIB,
        },
        csrf,
      );
      applyStorageStatus(updated);
      setStorageMsg({
        tone: 'ok',
        text: `Saved. Active quota is ${formatStorageSize(updated.settings.quota_bytes)} under ${updated.settings.vps_root_path}.`,
      });
    } catch (err) {
      setStorageMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to update storage settings.',
      });
    } finally {
      setStorageBusy(false);
    }
  };

  const vpsEnvSnippet = () => {
    const quotaGB = Math.max(1, Number.parseInt(quotaGBInput(), 10) || 10);
    const maxMB = Math.max(1, Number.parseInt(maxUploadMBInput(), 10) || 64);
    const root = vpsRootInput().trim() || '/srv/vibe-music';
    return [
      'MYPOP_IMAGE=ghcr.io/tranducanh3103/vibe-music:latest',
      `VPS_STORAGE_ROOT=${root}`,
      `STORAGE_QUOTA_BYTES=${quotaGB * GIB}`,
      `IMPORT_MAX_UPLOAD_BYTES=${maxMB * MIB}`,
    ].join('\n');
  };

  const handleCopyEnv = async () => {
    try {
      await navigator.clipboard.writeText(vpsEnvSnippet());
      setEnvCopied(true);
      setTimeout(() => setEnvCopied(false), 2000);
    } catch {
      setStorageMsg({ tone: 'error', text: 'Clipboard permission denied; copy the snippet manually.' });
    }
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5 sm:p-6">
        <h1
          id="main-heading"
          tabindex="-1"
          class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
        >
          Settings
        </h1>
        <A
          href="/health"
          class="glass-pill touch-target inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-glass-floating)]"
        >
          <ActivityIcon class="h-4 w-4" />
          <span>System Health</span>
        </A>
      </div>

      {/* Appearance — explicit Light / Dark / System segmented glass pill */}
      <section class="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5 sm:p-6">
        <div>
          <h2 class="text-base font-semibold text-[var(--color-text)]">Appearance</h2>
          <p class="text-sm text-[var(--color-text-muted)]">
            Choose sunlit light glass, twilight dark glass, or follow your device.
          </p>
        </div>
        <div class="glass-pill flex items-center gap-1 rounded-full p-1">
          <For each={themeOptions}>
            {(opt) => {
              const active = () => schemeOverride() === opt.value;
              return (
                <button
                  type="button"
                  aria-pressed={active()}
                  onClick={() => setTheme(opt.value)}
                  class={`touch-target inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors ${
                    active()
                      ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)] shadow-sm'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  <Show when={opt.value === 'light'}>
                    <SunIcon class="h-3.5 w-3.5" />
                  </Show>
                  <Show when={opt.value === 'dark'}>
                    <MoonIcon class="h-3.5 w-3.5" />
                  </Show>
                  <span>{opt.label}</span>
                </button>
              );
            }}
          </For>
        </div>
      </section>

      {/* Change Password */}
      <section class="glass-panel flex flex-col gap-4 rounded-2xl p-5 sm:p-6">
        <div class="flex items-center gap-2">
          <ShieldIcon class="h-5 w-5 text-[var(--color-accent)]" />
          <h2 class="text-base font-semibold text-[var(--color-text)]">Change Password</h2>
        </div>

        <Show when={pwStatus()}>
          {(st) => (
            <p
              role={st().tone === 'error' ? 'alert' : 'status'}
              class={`rounded-xl px-4 py-2.5 text-sm ${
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
      <section class="glass-panel flex flex-col gap-3 rounded-2xl p-5 sm:p-6">
        <h2 class="text-base font-semibold text-[var(--color-text)]">Active Sessions</h2>
        <ul class="divide-y divide-[var(--color-glass-border)]/70">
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
                    Last seen {formatRelativeTime(s.last_seen_at)} &middot; Created{' '}
                    {formatRelativeTime(s.created_at)}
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
        {/* VPS Shared Root Storage & Quota Policy (Default 10 GB, expandable) */}
        <section class="glass-panel flex flex-col gap-5 rounded-2xl p-5 sm:p-6">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-glass-border)] pb-4">
            <div class="flex items-center gap-2">
              <FolderIcon class="h-5 w-5 text-[var(--color-accent)]" />
              <div>
                <h2 class="text-base font-semibold text-[var(--color-text)]">
                  VPS Storage &amp; Quota
                </h2>
                <p class="text-xs text-[var(--color-text-muted)]">
                  Unified root directory and shared storage limit (default 10 GB, expandable anytime).
                </p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void loadStorage()}>
              <RefreshIcon class="h-4 w-4" />
              <span>Refresh usage</span>
            </Button>
          </div>

          <Show when={storageStatus()}>
            {(st) => {
              const pct = () => Math.min(100, Math.round(st().usage.used_percent));
              const tone = () =>
                st().usage.quota_exceeded
                  ? 'error'
                  : st().usage.used_percent >= 85
                    ? 'warn'
                    : 'ok';
              const label = () =>
                st().usage.quota_exceeded
                  ? 'Quota full'
                  : st().usage.used_percent >= 85
                    ? 'Near limit'
                    : 'Healthy';
              return (
                <div class="flex flex-col gap-3 rounded-2xl bg-[var(--color-glass-subtle)]/55 p-4">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <span class="tabular-nums text-sm font-semibold text-[var(--color-text)]">
                        {formatStorageSize(st().usage.total_used_bytes)} /{' '}
                        {formatStorageSize(st().usage.quota_bytes)}
                      </span>
                      <StatusBadge tone={tone()} label={label()} />
                    </div>
                    <span class="tabular-nums text-xs text-[var(--color-text-muted)]">
                      {formatStorageSize(st().usage.remaining_bytes)} remaining &middot;{' '}
                      {st().usage.music_file_count} audio files
                    </span>
                  </div>
                  <progress
                    class="import-progress w-full"
                    value={pct()}
                    max={100}
                    aria-label="VPS storage usage"
                  />
                  <div class="flex flex-wrap gap-2 text-xs text-[var(--color-text-muted)]">
                    <span class="glass-pill rounded-full px-3 py-1 tabular-nums">
                      Music: {formatStorageSize(st().usage.music_bytes)}
                    </span>
                    <span class="glass-pill rounded-full px-3 py-1 tabular-nums">
                      Imports: {formatStorageSize(st().usage.imports_bytes)}
                    </span>
                    <span class="glass-pill rounded-full px-3 py-1 tabular-nums">
                      Database: {formatStorageSize(st().usage.data_bytes)}
                    </span>
                    <span class="glass-pill rounded-full px-3 py-1 tabular-nums">
                      Backups: {formatStorageSize(st().usage.backups_bytes)}
                    </span>
                  </div>
                </div>
              );
            }}
          </Show>

          <Show when={storageMsg()}>
            {(msg) => (
              <p
                role={msg().tone === 'error' ? 'alert' : 'status'}
                class={`rounded-xl px-4 py-2.5 text-sm ${
                  msg().tone === 'error'
                    ? 'bg-[var(--color-status-error-bg)] text-[var(--color-status-error-fg)]'
                    : 'bg-[var(--color-status-ok-bg)] text-[var(--color-status-ok-fg)]'
                }`}
              >
                {msg().text}
              </p>
            )}
          </Show>

          <form onSubmit={(e) => void handleSaveStorage(e)} class="flex flex-col gap-4">
            <div class="grid gap-4 sm:grid-cols-2">
              <div class="flex flex-col gap-1.5">
                <label for="vps-root-path" class="text-sm font-medium text-[var(--color-text)]">
                  VPS shared root directory
                </label>
                <input
                  id="vps-root-path"
                  type="text"
                  required
                  value={vpsRootInput()}
                  onInput={(e) => setVpsRootInput(e.currentTarget.value)}
                  placeholder="/srv/vibe-music"
                  class="form-input font-mono text-sm"
                />
              </div>

              <div class="flex flex-col gap-1.5">
                <label for="import-subpath" class="text-sm font-medium text-[var(--color-text)]">
                  Import subfolder (inside music/)
                </label>
                <input
                  id="import-subpath"
                  type="text"
                  required
                  value={importSubInput()}
                  onInput={(e) => setImportSubInput(e.currentTarget.value)}
                  placeholder="imports"
                  class="form-input font-mono text-sm"
                />
              </div>

              <div class="flex flex-col gap-1.5">
                <label for="storage-quota-gb" class="text-sm font-medium text-[var(--color-text)]">
                  Storage quota (GB)
                </label>
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    id="storage-quota-gb"
                    type="number"
                    min={1}
                    max={10240}
                    step={1}
                    required
                    value={quotaGBInput()}
                    onInput={(e) => setQuotaGBInput(e.currentTarget.value)}
                    class="form-input tabular-nums min-w-[7rem] flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => expandQuotaBy(10)}
                  >
                    +10 GB
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => expandQuotaBy(50)}
                  >
                    +50 GB
                  </Button>
                </div>
              </div>

              <div class="flex flex-col gap-1.5">
                <label for="max-upload-mb" class="text-sm font-medium text-[var(--color-text)]">
                  Max single upload (MB)
                </label>
                <input
                  id="max-upload-mb"
                  type="number"
                  min={1}
                  max={256}
                  step={1}
                  required
                  value={maxUploadMBInput()}
                  onInput={(e) => setMaxUploadMBInput(e.currentTarget.value)}
                  class="form-input tabular-nums"
                />
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span class="mr-1 text-xs text-[var(--color-text-muted)]">Quick quota:</span>
              <For each={quotaPresetsGB}>
                {(gb) => {
                  const active = () => Number.parseInt(quotaGBInput(), 10) === gb;
                  return (
                    <button
                      type="button"
                      onClick={() => setQuotaGBInput(String(gb))}
                      class={`pressable cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        active()
                          ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                          : 'glass-pill text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {gb >= 1000 ? '1 TB' : `${gb} GB`}
                    </button>
                  );
                }}
              </For>
            </div>

            <Show when={storageStatus()}>
              {(st) => (
                <div class="flex flex-col gap-2 rounded-2xl border border-[var(--color-glass-border)]/70 bg-[var(--color-glass-subtle)]/35 p-4 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-semibold text-[var(--color-text)]">
                      Derived VPS Directory Layout
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyEnv()}
                      class="glass-pill pressable cursor-pointer rounded-full px-3 py-1 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-glass-floating)]"
                    >
                      {envCopied() ? 'Copied .env' : 'Copy VPS .env'}
                    </button>
                  </div>
                  <div class="grid gap-1 font-mono text-[11px] text-[var(--color-text-muted)] sm:grid-cols-2">
                    <span>Music: {st().paths.vps_music_dir}</span>
                    <span>Imports: {st().paths.vps_imports_dir}</span>
                    <span>Database: {st().paths.vps_data_dir}</span>
                    <span>Backups: {st().paths.vps_backups_dir}</span>
                    <span>Gonic data: {st().paths.vps_gonic_data_dir}</span>
                    <span>Gonic cache: {st().paths.vps_gonic_cache_dir}</span>
                  </div>
                </div>
              )}
            </Show>

            <div class="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" disabled={storageBusy()}>
                Save storage policy
              </Button>
            </div>
          </form>
        </section>

        <section class="glass-panel flex flex-col gap-5 rounded-2xl p-5 sm:p-6">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-glass-border)] pb-4">
            <div class="flex items-center gap-2">
              <UsersIcon class="h-5 w-5 text-[var(--color-accent)]" />
              <h2 class="text-base font-semibold text-[var(--color-text)]">
                Family &amp; Library Admin
              </h2>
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
              <Show when={scanMsg()}>{(msg) => <span>{msg()}</span>}</Show>
            </div>
          </Show>

          <Show when={adminErr()}>
            {(msg) => (
              <p
                role="alert"
                class="rounded-xl bg-[var(--color-status-error-bg)] px-4 py-2.5 text-sm text-[var(--color-status-error-fg)]"
              >
                {msg()}
              </p>
            )}
          </Show>

          <ul class="divide-y divide-[var(--color-glass-border)]/70">
            <For each={users()}>
              {(u) => (
                <li class="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-[var(--color-text)]">{u.username}</span>
                    <StatusBadge
                      tone={u.disabled ? 'error' : 'ok'}
                      label={u.disabled ? 'Disabled' : u.role}
                    />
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
            <label for="new-u-name" class="text-sm font-medium text-[var(--color-text)]">
              Username
            </label>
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
            <label for="new-u-pw" class="text-sm font-medium text-[var(--color-text)]">
              Temporary password (12+ chars)
            </label>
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
            <label for="new-u-role" class="text-sm font-medium text-[var(--color-text)]">
              Role
            </label>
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
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create account
            </Button>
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
            <label for="rst-pw" class="text-sm font-medium text-[var(--color-text)]">
              New password (12+ chars)
            </label>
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
            <Button variant="ghost" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Reset password
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
