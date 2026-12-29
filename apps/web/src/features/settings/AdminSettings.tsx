import { ApiError } from '../../lib/http';
import { t } from '../../lib/i18n';
import { createLongPress } from '../../lib/longPress';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { EditIcon, LibraryIcon, MoreHorizontalIcon, PlusIcon, RefreshIcon, SearchIcon, TrashIcon, UsersIcon } from '../../components/Icons';
import { ModalDialog } from '../../components/ModalDialog';
import { SkeletonCardRows } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../auth/authContext';
import { ConfirmDeleteDialog } from '../library/LibraryCrudDialogs';
import { useOptionalTrackMenu, type CustomMenuAction } from '../library/TrackContextMenu';
import { PasswordField, newPasswordHint, validNewPassword } from './PasswordField';
import { SettingsFeedback, SettingsPanel, type SettingsNotice } from './SettingsPanel';
import {
  createAdminUser,
  deleteAdminUser,
  fetchAdminUsers,
  fetchLibraryScanStatus,
  resetAdminUserPassword,
  setAdminUserDisabled,
  setAdminUserEmail,
  startLibraryScan,
  updateAdminUser,
  type ManagedUser,
  type ScanStatus,
} from './settingsApi';

export function AdminSettings() {
  const auth = useAuth();
  const trackMenu = useOptionalTrackMenu();
  const [users, setUsers] = createSignal<ManagedUser[]>();
  const [search, setSearch] = createSignal('');
  const [accountNotice, setAccountNotice] = createSignal<SettingsNotice>();
  const [accountBusy, setAccountBusy] = createSignal(false);
  const [usersLoading, setUsersLoading] = createSignal(false);
  const [createOpen, setCreateOpen] = createSignal(false);
  const [editTarget, setEditTarget] = createSignal<ManagedUser>();
  const [deleteTarget, setDeleteTarget] = createSignal<ManagedUser>();
  const [emailTarget, setEmailTarget] = createSignal<ManagedUser>();
  const [resetTarget, setResetTarget] = createSignal<ManagedUser>();
  const [dialogError, setDialogError] = createSignal<string>();
  const [scan, setScan] = createSignal<ScanStatus>();
  const [scanNotice, setScanNotice] = createSignal<SettingsNotice>();
  const [scanBusy, setScanBusy] = createSignal(false);

  const matches = createMemo(() => {
    const query = search().trim().toLowerCase();
    return (users() ?? []).filter((user) => user.username.toLowerCase().includes(query));
  });

  const loadUsers = async () => {
    if (!auth.user() || usersLoading()) return;
    setUsersLoading(true);
    setAccountNotice(undefined);
    try {
      setUsers(await fetchAdminUsers());
    } catch (error) {
      setAccountNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load accounts.' });
    } finally {
      setUsersLoading(false);
    }
  };

  const refreshScan = async () => {
    try {
      setScan(await fetchLibraryScanStatus());
      setScanNotice(undefined);
    } catch (error) {
      setScanNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not check library scan status.' });
    }
  };

  onMount(() => {
    void loadUsers();
    void refreshScan();
  });

  createEffect(() => {
    if (!scan()?.scanning || scanNotice()?.tone === 'error') return;
    const timer = window.setTimeout(() => void refreshScan(), 3000);
    onCleanup(() => window.clearTimeout(timer));
  });

  const scanLibrary = async () => {
    const csrf = auth.csrfToken();
    if (!csrf || scanBusy() || scan()?.scanning) return;
    setScanBusy(true);
    setScanNotice(undefined);
    try {
      const result = await startLibraryScan(csrf);
      setScan(result);
      setScanNotice({ tone: 'ok', text: result.scanning ? 'Library scan started.' : 'Library scan completed.' });
    } catch (error) {
      setScanNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not start a library scan.' });
    } finally {
      setScanBusy(false);
    }
  };

  const createAccount = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || accountBusy()) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get('username') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const role = form.get('role') === 'admin' ? 'admin' : 'member';
    if (!username || !validNewPassword(password)) {
      setDialogError(!username ? 'Enter a username.' : 'The temporary password must be 12–128 bytes long.');
      return;
    }
    setAccountBusy(true);
    setDialogError(undefined);
    try {
      await createAdminUser(username, password, role, csrf, String(form.get('email') ?? '').trim());
      setCreateOpen(false);
      setSearch('');
      await loadUsers();
      if (users()) setAccountNotice((previous) => previous ?? { tone: 'ok', text: `Created account for ${username}.` });
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : 'Could not create the account.');
    } finally {
      setAccountBusy(false);
    }
  };

  const saveAccountEdit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }, target: ManagedUser) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || accountBusy()) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get('username') ?? '').trim();
    const isSelf = target.id === auth.user()?.id;
    const role = isSelf ? target.role : (form.get('role') === 'admin' ? 'admin' : 'member');
    const disabled = isSelf ? false : form.get('disabled') === 'on';
    if (!username) {
      setDialogError(t('uiEnterAUsername'));
      return;
    }
    setAccountBusy(true);
    setDialogError(undefined);
    try {
      const updated = await updateAdminUser(target.id, { username, role, disabled }, csrf);
      setUsers((previous) => previous?.map((item) => item.id === target.id ? updated : item));
      setEditTarget(undefined);
      if (isSelf) await auth.refresh();
      setAccountNotice({ tone: 'ok', text: t('crudAccountUpdated', [updated.username]) });
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : t('uiCouldNotUpdateTheAccount'));
    } finally {
      setAccountBusy(false);
    }
  };

  const confirmDeleteAccount = async () => {
    const target = deleteTarget();
    const csrf = auth.csrfToken();
    if (!target || !csrf || accountBusy() || target.id === auth.user()?.id) return;
    setAccountBusy(true);
    setAccountNotice(undefined);
    try {
      await deleteAdminUser(target.id, csrf);
      setUsers((previous) => previous?.filter((item) => item.id !== target.id));
      setDeleteTarget(undefined);
      setAccountNotice({ tone: 'ok', text: t('crudAccountDeleted', [target.username]) });
    } catch (error) {
      setAccountNotice({ tone: 'error', text: error instanceof Error ? error.message : t('uiCouldNotUpdateTheAccount') });
      setDeleteTarget(undefined);
    } finally {
      setAccountBusy(false);
    }
  };

  const userMenuActions = (user: ManagedUser): CustomMenuAction[] => {
    const isSelf = user.id === auth.user()?.id;
    const actions: CustomMenuAction[] = [
      {
        id: 'edit-account',
        label: t('crudEditAccount'),
        icon: <EditIcon class="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />,
        onSelect: () => {
          setDialogError(undefined);
          setEditTarget(user);
        },
      },
      {
        id: 'edit-email',
        label: t('editEmail'),
        onSelect: () => {
          setDialogError(undefined);
          setEmailTarget(user);
        },
      },
      {
        id: 'reset-password',
        label: t('uiResetPassword'),
        onSelect: () => {
          setDialogError(undefined);
          setResetTarget(user);
        },
      },
    ];
    if (!isSelf) {
      actions.push(
        {
          id: 'toggle-disable',
          label: user.disabled ? t('uiEnable') : t('uiDisable'),
          dividerBefore: true,
          onSelect: () => void toggleAccount(user),
        },
        {
          id: 'delete-account',
          label: t('crudDeleteAccount'),
          danger: true,
          icon: <TrashIcon class="h-4 w-4 shrink-0" />,
          onSelect: () => {
            setDeleteTarget(user);
          },
        },
      );
    }
    return actions;
  };

  const toggleAccount = async (user: ManagedUser) => {
    const csrf = auth.csrfToken();
    if (!csrf || accountBusy() || user.id === auth.user()?.id) return;
    setAccountBusy(true);
    setAccountNotice(undefined);
    try {
      const updated = await setAdminUserDisabled(user.id, !user.disabled, csrf);
      setUsers((previous) => previous?.map((item) => item.id === user.id ? updated : item));
      setAccountNotice({ tone: 'ok', text: t(updated.disabled ? 'adminAccountDisabled' : 'adminAccountEnabled', [updated.username]) });
    } catch (error) {
      setAccountNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not update the account.' });
    } finally {
      setAccountBusy(false);
    }
  };

  const saveEmail = async (event: SubmitEvent, target: ManagedUser) => {
    event.preventDefault();
    const token = auth.csrfToken();
    if (!token || !(event.currentTarget instanceof HTMLFormElement) || accountBusy()) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    setAccountBusy(true);
    setDialogError(undefined);
    try {
      await setAdminUserEmail(target.id, email, token);
      setEmailTarget(undefined);
      if (target.id === auth.user()?.id && email !== (target.auth_email ?? '')) {
        await auth.refresh();
        return;
      }
      await loadUsers();
      setAccountNotice({ tone: 'ok', text: t('emailSaved') });
    } catch (error) {
      setDialogError(error instanceof ApiError && error.code === 'MAIL_UNAVAILABLE' ? t('mailUnavailable')
        : error instanceof ApiError && error.code === 'INVALID_EMAIL' ? t('invalidEmail') : t('authError'));
    } finally {
      setAccountBusy(false);
    }
  };

  const resetPassword = async (event: SubmitEvent & { currentTarget: HTMLFormElement }, target: ManagedUser) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || accountBusy()) return;
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    if (!validNewPassword(password)) {
      setDialogError('The new password must be 12–128 bytes long.');
      return;
    }
    setAccountBusy(true);
    setDialogError(undefined);
    try {
      await resetAdminUserPassword(target.id, password, csrf);
      setResetTarget(undefined);
      setAccountNotice({ tone: 'ok', text: `Password reset for ${target.username}.` });
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : 'Could not reset the password.');
    } finally {
      setAccountBusy(false);
    }
  };

  return (
    <>
      <SettingsPanel
        id="settings-users" title={t('uiFamilyLibraryAdmin')} description={t('uiManageWhoCanAccessThisLibrary')}
        icon={<UsersIcon class="size-5" />}
        action={<Button size="sm" variant="primary" disabled={accountBusy()} onClick={() => {
          setDialogError(undefined);
          setCreateOpen(true);
        }}><PlusIcon class="size-4" /> {t('uiAddUser')}</Button>}
      >
        <div class="grid gap-3">
          <Show when={accountNotice()}>{(notice) => <SettingsFeedback {...notice()} />}</Show>
          <Show when={users()} fallback={
            <Show when={usersLoading()} fallback={<Button size="sm" onClick={() => void loadUsers()}>{t('uiRetryLoadingAccounts')}</Button>}>
              <SkeletonCardRows label={t('uiLoadingAccounts')} rows={3} withThumb={false} />
            </Show>
          }>
            <div class="relative">
              <SearchIcon class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <input class="form-input !pl-9" type="search" aria-label={t('uiFindAnAccount')} placeholder={t('uiFindAnAccount')}
                value={search()} onInput={(event) => setSearch(event.currentTarget.value)} />
            </div>
            <ul class="divide-y divide-[var(--color-glass-border)]/70">
              <For each={matches()} fallback={<li class="py-2 text-sm text-[var(--color-text-muted)]">
                {search().trim() ? t('uiNoAccountsMatchYourSearch') : t('uiNoAccountsFound')}
              </li>}>
                {(user) => {
                  const lp = createLongPress({
                    disabled: () => !trackMenu,
                    onOpen: (pos) =>
                      trackMenu?.openActionMenu(
                        { title: user.username, subtitle: user.auth_email || t('noRecoveryEmail') },
                        userMenuActions(user),
                        pos,
                      ),
                  });
                  onCleanup(() => lp.dispose());
                  return (
                    <li
                      class="long-press-target flex flex-wrap items-center justify-between gap-2 py-3"
                      onContextMenu={lp.onContextMenu}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                    >
                      <div class="flex min-w-0 flex-wrap items-center gap-2">
                        <span class="break-all text-sm font-semibold">{user.username}</span>
                        <StatusBadge tone="neutral" label={user.role === 'admin' ? t('uiAdministrator') : t('uiMember')} />
                        <span class="basis-full break-all text-xs text-[var(--color-text-muted)]">
                          {user.auth_email || t('noRecoveryEmail')}
                        </span>
                        <Show when={user.disabled}><StatusBadge tone="error" label={t('uiDisabled')} /></Show>
                        <Show when={user.id === auth.user()?.id}><span class="text-xs text-[var(--color-text-muted)]">{t('uiYou')}</span></Show>
                      </div>
                      <div class="mobile-control-row flex flex-wrap items-center gap-1">
                        <Button size="sm" variant="ghost" disabled={accountBusy()} onClick={() => {
                          setDialogError(undefined);
                          setEditTarget(user);
                        }}>{t('uiEdit')}</Button>
                        <Button size="sm" variant="ghost" disabled={accountBusy()} onClick={() => {
                          setDialogError(undefined);
                          setEmailTarget(user);
                        }}>{t('editEmail')}</Button>
                        <Button size="sm" variant="ghost" disabled={accountBusy()} onClick={() => {
                          setDialogError(undefined);
                          setResetTarget(user);
                        }}>{t('uiResetPassword')}</Button>
                        <Show when={user.id !== auth.user()?.id}>
                          <Button size="sm" disabled={accountBusy()} onClick={() => void toggleAccount(user)}>
                            {user.disabled ? t('uiEnable') : t('uiDisable')}
                          </Button>
                          <Button size="sm" variant="ghost" aria-label={t('crudDeleteAccount')} disabled={accountBusy()} onClick={() => setDeleteTarget(user)}>
                            <TrashIcon class="h-4 w-4 text-[var(--color-status-error-fg)]" />
                          </Button>
                        </Show>
                        <Show when={trackMenu}>
                          <button
                            type="button"
                            aria-label={t('uiMoreOptionsFor', [user.username])}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              trackMenu?.openActionMenu(
                                { title: user.username, subtitle: user.auth_email || t('noRecoveryEmail') },
                                userMenuActions(user),
                                { x: rect.left - 180, y: rect.bottom + 6 },
                              );
                            }}
                            class="touch-target pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-glass-floating)] hover:text-[var(--color-text)]"
                          >
                            <MoreHorizontalIcon class="h-4 w-4" />
                          </button>
                        </Show>
                      </div>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
        </div>
      </SettingsPanel>

      <SettingsPanel
        id="settings-library" title={t('uiLibraryScan')} description={t('uiIndexAudioThatWasAddedToTheServer')}
        icon={<LibraryIcon class="size-5" />}
        action={<Button size="sm" disabled={scanBusy() || !!scan()?.scanning} onClick={() => void scanLibrary()}>
          <RefreshIcon class="size-4" /> {scanBusy() ? t('uiStarting') : t('uiScanLibrary')}
        </Button>}
      >
        <div class="grid justify-items-start gap-2">
          <Show when={scan()} fallback={
            <Show when={!scanNotice()}><p class="text-sm text-[var(--color-text-muted)]" role="status">{t('uiCheckingLibraryStatus')}</p></Show>
          }>
            {(status) => <StatusBadge tone={status().scanning ? 'warn' : 'ok'}
              label={status().scanning ? t('uiScanInProgress') : t('uiIndexed', [status().count])} />}
          </Show>
          <Show when={scanNotice()}>{(notice) => <SettingsFeedback {...notice()} />}</Show>
          <Show when={scanNotice()?.tone === 'error'}>
            <Button size="sm" variant="ghost" onClick={() => void refreshScan()}>{t('uiCheckScanStatus')}</Button>
          </Show>
        </div>
      </SettingsPanel>

      <Show when={createOpen()}>
        <ModalDialog open title={t('uiAddFamilyAccount')} onClose={() => setCreateOpen(false)}>
          <form onSubmit={createAccount}>
            <fieldset disabled={accountBusy()} class="grid min-w-0 gap-4">
              <label class="grid gap-1.5 text-sm font-medium">
                {t('username')}
                <input name="username" type="text" autocomplete="section-create username" autocapitalize="none"
                  spellcheck={false} minlength={3} maxlength={32} required autofocus class="form-input" />
              </label>
              <PasswordField id="new-u-pw" name="password" label={t('uiTemporaryPassword')}
                autocomplete="section-create new-password" hint={newPasswordHint} />
              <label class="grid gap-1.5 text-sm font-medium">
                {t('securityEmail')}
                <input name="email" type="email" autocomplete="section-create email" maxlength={254} class="form-input" aria-describedby="create-email-hint" />
              </label>
              <p id="create-email-hint" class="-mt-2 text-xs text-[var(--color-text-muted)]">{t('createEmailHint')}</p>
              <label class="grid gap-1.5 text-sm font-medium">
                {t('uiRole')}
                <select name="role" class="form-input">
                  <option value="member" selected>{t('uiMember')}</option>
                  <option value="admin">{t('uiAdministrator')}</option>
                </select>
              </label>
              <Show when={dialogError()}>{(error) => <SettingsFeedback tone="error" text={error()} />}</Show>
              <div class="mobile-control-row flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => setCreateOpen(false)}>{t('cancel')}</Button>
                <Button variant="primary" type="submit">{accountBusy() ? t('uiCreating') : t('uiCreateAccount')}</Button>
              </div>
            </fieldset>
          </form>
        </ModalDialog>
      </Show>

      <Show when={editTarget()} keyed>
        {(target) => {
          const isSelf = target.id === auth.user()?.id;
          return (
            <ModalDialog open title={t('crudEditAccount')} onClose={() => setEditTarget(undefined)}>
              <form onSubmit={(event) => void saveAccountEdit(event, target)}>
                <fieldset disabled={accountBusy()} class="grid min-w-0 gap-4">
                  <label class="grid gap-1.5 text-sm font-medium">
                    {t('username')}
                    <input name="username" type="text" minlength={3} maxlength={32} required autofocus value={target.username} class="form-input" />
                  </label>
                  <label class="grid gap-1.5 text-sm font-medium">
                    {t('uiRole')}
                    <select name="role" class="form-input" disabled={isSelf} value={target.role}>
                      <option value="member">{t('uiMember')}</option>
                      <option value="admin">{t('uiAdministrator')}</option>
                    </select>
                  </label>
                  <Show when={!isSelf}>
                    <label class="glass-pill flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm">
                      <input type="checkbox" name="disabled" checked={target.disabled} class="h-4 w-4 accent-[var(--color-accent)]" />
                      <span>{t('uiDisabled')}</span>
                    </label>
                  </Show>
                  <Show when={dialogError()}>{(error) => <SettingsFeedback tone="error" text={error()} />}</Show>
                  <div class="mobile-control-row flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" onClick={() => setEditTarget(undefined)}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary">{accountBusy() ? t('working') : t('uiSaveChanges')}</Button>
                  </div>
                </fieldset>
              </form>
            </ModalDialog>
          );
        }}
      </Show>

      <ConfirmDeleteDialog
        open={!!deleteTarget()}
        title={t('crudDeleteAccount')}
        description={t('crudDeleteAccountConfirm', [deleteTarget()?.username ?? ''])}
        confirmLabel={t('crudDeleteAccount')}
        busy={accountBusy()}
        onConfirm={confirmDeleteAccount}
        onClose={() => setDeleteTarget(undefined)}
      />

      <Show when={emailTarget()} keyed>
        {(target) => (
          <ModalDialog open title={t('securityEmail')} onClose={() => setEmailTarget(undefined)}>
            <form onSubmit={(event) => void saveEmail(event, target)}>
              <fieldset disabled={accountBusy()} class="grid min-w-0 gap-4">
                <p class="text-sm font-semibold">{target.username}</p>
                <label class="grid gap-1.5 text-sm font-medium">
                  {t('securityEmail')}
                  <input name="email" type="email" autocomplete="email" value={target.auth_email ?? ''}
                    maxlength={254} aria-describedby="auth-email-hint" class="form-input" autofocus />
                </label>
                <p id="auth-email-hint" class="text-sm text-[var(--color-text-muted)]">{t('securityEmailHint')}</p>
                <Show when={dialogError()}>{(error) => <SettingsFeedback tone="error" text={error()} />}</Show>
                <div class="mobile-control-row flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" onClick={() => setEmailTarget(undefined)}>{t('cancel')}</Button>
                  <Button type="submit" variant="primary">{accountBusy() ? t('working') : t('save')}</Button>
                </div>
              </fieldset>
            </form>
          </ModalDialog>
        )}
      </Show>

      <Show when={resetTarget()} keyed>
        {(target) => (
          <ModalDialog open title={t('uiResetPasswordFor', [target.username])} onClose={() => setResetTarget(undefined)}>
            <form onSubmit={(event) => void resetPassword(event, target)}>
              <fieldset disabled={accountBusy()} class="grid min-w-0 gap-4">
                <label class="grid gap-1.5 text-sm font-medium">
                  {t('username')}
                  <input name="username" autocomplete="section-reset username" value={target.username}
                    readOnly class="form-input" />
                </label>
                <PasswordField id="rst-pw" name="password" label={t('newPassword')}
                  autocomplete="section-reset new-password" hint={newPasswordHint} autofocus />
                <Show when={dialogError()}>{(error) => <SettingsFeedback tone="error" text={error()} />}</Show>
                <div class="mobile-control-row flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" onClick={() => setResetTarget(undefined)}>{t('cancel')}</Button>
                  <Button type="submit" variant="primary">{accountBusy() ? t('uiResetting') : t('uiResetPassword')}</Button>
                </div>
              </fieldset>
            </form>
          </ModalDialog>
        )}
      </Show>
    </>
  );
}
