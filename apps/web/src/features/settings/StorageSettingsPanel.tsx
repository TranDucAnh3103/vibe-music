import { t } from '../../lib/i18n';
import { For, Show, createSignal, onMount } from 'solid-js';
import { Button } from '../../components/Button';
import { ChevronDownIcon, FolderIcon, RefreshIcon } from '../../components/Icons';
import { SkeletonStoragePanel } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../auth/authContext';
import { SettingsFeedback, SettingsPanel, type SettingsNotice } from './SettingsPanel';
import { fetchAdminStorage, updateAdminStorage, type StorageSettings, type StorageStatus } from './settingsApi';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const quotaPresets = [10, 25, 50, 100, 250, 500, 1000];

function formatStorageSize(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(bytes % GIB === 0 ? 0 : 2)} GB`;
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function storageDraft(settings: StorageSettings) {
  return {
    root: settings.vps_root_path,
    folder: settings.import_subpath,
    quota: String(settings.quota_bytes / GIB),
    maxUpload: String(settings.max_upload_bytes / MIB),
  };
}

export function StorageSettingsPanel() {
  const auth = useAuth();
  const [storage, setStorage] = createSignal<StorageStatus>();
  const [draft, setDraft] = createSignal({ root: '', folder: '', quota: '', maxUpload: '' });
  const [notice, setNotice] = createSignal<SettingsNotice>();
  const [loading, setLoading] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const dirty = () => {
    const current = storage();
    const next = draft();
    return !!current && (
      next.root.trim() !== current.settings.vps_root_path ||
      next.folder.trim() !== current.settings.import_subpath ||
      Math.round(Number(next.quota) * GIB) !== current.settings.quota_bytes ||
      Math.round(Number(next.maxUpload) * MIB) !== current.settings.max_upload_bytes
    );
  };

  const updateDraft = (field: keyof ReturnType<typeof storageDraft>, value: string) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setNotice(undefined);
  };

  const loadStorage = async () => {
    if (loading() || saving()) return;
    setLoading(true);
    setNotice(undefined);
    setCopied(false);
    try {
      const result = await fetchAdminStorage();
      if (!result?.settings || !result.usage || !result.paths) throw new Error('Storage data is unavailable.');
      if (!dirty()) setDraft(storageDraft(result.settings));
      setStorage(result);
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not load storage settings.' });
    } finally {
      setLoading(false);
    }
  };

  onMount(() => void loadStorage());

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const csrf = auth.csrfToken();
    if (!csrf || !dirty() || loading() || saving()) return;
    const next = draft();
    const quota = Math.round(Number(next.quota) * GIB);
    const maxUpload = Math.round(Number(next.maxUpload) * MIB);
    if (!(quota >= GIB && quota <= 10240 * GIB) || !(maxUpload >= MIB && maxUpload <= 256 * MIB)) {
      setNotice({ tone: 'error', text: 'Enter a storage quota of 1–10,240 GB and an upload limit of 1–256 MB.' });
      return;
    }
    setSaving(true);
    setNotice(undefined);
    try {
      const result = await updateAdminStorage({
        vps_root_path: next.root.trim(),
        import_subpath: next.folder.trim(),
        quota_bytes: quota,
        max_upload_bytes: maxUpload,
      }, csrf);
      setStorage(result);
      setDraft(storageDraft(result.settings));
      setCopied(false);
      setNotice({
        tone: 'ok',
        text: t('storageQuotaSaved', [formatStorageSize(result.settings.quota_bytes), result.settings.vps_root_path]),
      });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save the storage policy.' });
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    const current = storage();
    if (current) setDraft(storageDraft(current.settings));
    setNotice(undefined);
  };

  const envSnippet = (settings: StorageSettings) => [
    'MYPOP_IMAGE=ghcr.io/tranducanh3103/vibe-music:latest',
    `VPS_STORAGE_ROOT=${settings.vps_root_path}`,
    `STORAGE_QUOTA_BYTES=${settings.quota_bytes}`,
    `IMPORT_MAX_UPLOAD_BYTES=${settings.max_upload_bytes}`,
  ].join('\n');

  const copyEnv = async (settings: StorageSettings) => {
    try {
      await navigator.clipboard.writeText(envSnippet(settings));
      setCopied(true);
    } catch {
      setNotice({ tone: 'error', text: 'Clipboard unavailable. Select the .env text below to copy it.' });
    }
  };

  const increaseQuota = (delta: number) => {
    const quota = Number(draft().quota);
    updateDraft('quota', String(Math.min(10240, (quota > 0 ? quota : 1) + delta)));
  };

  return (
    <SettingsPanel
      id="settings-storage" title={t('uiVpsStorageQuota')}
      description={t('uiManageSharedDiskSpaceImportFoldersAnd')}
      icon={<FolderIcon class="size-5" />}
      action={<Button size="sm" disabled={loading() || saving()} onClick={() => void loadStorage()}>
        <RefreshIcon class="size-4" />
        {loading() ? t('uiRefreshing') : storage() ? t('uiRefreshUsage') : t('uiLoadStorageSettings')}
      </Button>}
    >
      <div class="flex min-w-0 flex-col gap-5">
        <Show when={notice()}>{(message) => <SettingsFeedback {...message()} />}</Show>
        <Show when={storage()} fallback={
          <Show when={loading()}><SkeletonStoragePanel label={t('uiLoadingStorageSettings')} /></Show>
        }>
          {(current) => {
            const usage = () => current().usage;
            return (
              <>
                <div class="grid gap-2 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/45 p-3.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-lg font-semibold tracking-tight tabular-nums text-[var(--color-text)]">
                      {formatStorageSize(usage().total_used_bytes)} / {formatStorageSize(usage().quota_bytes)}
                    </span>
                    <StatusBadge
                      tone={usage().quota_exceeded ? 'error' : usage().used_percent >= 85 ? 'warn' : 'ok'}
                      label={usage().quota_exceeded ? t('uiQuotaFull') : usage().used_percent >= 85 ? t('uiNearLimit') : t('uiSpaceAvailable')}
                    />
                  </div>
                  <progress class="import-progress w-full" value={Math.min(100, usage().used_percent)} max={100} aria-label={t('uiVpsStorageUsage')} />
                  <p class="text-xs text-[var(--color-text-muted)]">
                    {formatStorageSize(usage().remaining_bytes)} {t('uiRemaining')} {usage().music_file_count} {t('uiAudioFiles')}
                  </p>
                  <dl class="grid grid-cols-2 gap-2 border-t border-[var(--color-glass-border)] pt-2.5 text-xs @min-[32rem]:grid-cols-4">
                    <For each={[
                      ['Music', usage().music_bytes], ['Imports', usage().imports_bytes],
                      ['Database', usage().data_bytes], ['Backups', usage().backups_bytes],
                    ] as const}>
                      {([label, bytes]) => (
                        <div>
                          <dt class="text-[var(--color-text-muted)]">{label}</dt>
                          <dd class="mt-0.5 font-semibold tabular-nums text-[var(--color-text)]">{formatStorageSize(bytes)}</dd>
                        </div>
                      )}
                    </For>
                  </dl>
                </div>

                <form onSubmit={(event) => void save(event)} autocomplete="off">
                  <fieldset disabled={saving()} class="flex min-w-0 flex-col gap-4">
                    <div class="grid gap-3 @min-[32rem]:grid-cols-2">
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiVpsSharedRootDirectory')}
                        <input type="text" required value={draft().root}
                          onInput={(e) => updateDraft('root', e.currentTarget.value)} class="form-input w-full font-mono" />
                      </label>
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiImportSubfolderInsideMusic')}
                        <input type="text" required value={draft().folder}
                          onInput={(e) => updateDraft('folder', e.currentTarget.value)} class="form-input w-full font-mono" />
                      </label>
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiStorageQuotaGb')}
                        <input type="number" required min={1} max={10240} step="any" value={draft().quota}
                          onInput={(e) => updateDraft('quota', e.currentTarget.value)} class="form-input w-full tabular-nums" />
                      </label>
                      <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                        {t('uiMaxSingleUploadMb')}
                        <input type="number" required min={1} max={256} step="any" value={draft().maxUpload}
                          onInput={(e) => updateDraft('maxUpload', e.currentTarget.value)} class="form-input w-full tabular-nums" />
                      </label>
                    </div>
                    <div class="mobile-control-row flex flex-wrap items-center gap-2" role="group" aria-label={t('uiQuickStorageQuota')}>
                      <Button size="sm" onClick={() => increaseQuota(10)}>+10 GB</Button>
                      <Button size="sm" onClick={() => increaseQuota(50)}>+50 GB</Button>
                      <For each={quotaPresets}>
                        {(quota) => (
                          <Button size="sm" aria-pressed={Number(draft().quota) === quota}
                            variant={Number(draft().quota) === quota ? 'primary' : 'ghost'}
                            onClick={() => updateDraft('quota', String(quota))}>
                            {quota === 1000 ? '1 TB' : `${quota} GB`}
                          </Button>
                        )}
                      </For>
                    </div>
                    <div class="mobile-control-row flex flex-wrap items-center gap-2">
                      <Button type="submit" variant="primary" disabled={!dirty() || loading()}>
                        {saving() ? t('uiSaving') : t('uiSaveStoragePolicy')}
                      </Button>
                      <Show when={dirty()}><Button variant="ghost" onClick={discard}>{t('uiDiscardChanges')}</Button></Show>
                    </div>
                  </fieldset>
                </form>
                <details class="group min-w-0 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/35 px-3.5">
                  <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                    {t('uiServerPathsAndEnv')} <ChevronDownIcon class="size-4 group-open:rotate-180" />
                  </summary>
                  <div class="grid min-w-0 gap-3 pb-3.5">
                    <dl class="grid gap-2 break-all font-mono text-xs @min-[36rem]:grid-cols-2">
                      <For each={[
                        ['Music', current().paths.vps_music_dir], ['Imports', current().paths.vps_imports_dir],
                        ['Database', current().paths.vps_data_dir], ['Backups', current().paths.vps_backups_dir],
                        ['Gonic data', current().paths.vps_gonic_data_dir], ['Gonic cache', current().paths.vps_gonic_cache_dir],
                      ] as const}>
                        {([label, path]) => <div><dt class="font-semibold">{label}</dt><dd class="text-[var(--color-text-muted)]">{path}</dd></div>}
                      </For>
                    </dl>
                    <pre class="no-scrollbar overflow-x-auto rounded-lg bg-[var(--color-glass-subtle)] p-2.5 text-xs">{envSnippet(current().settings)}</pre>
                    <div>
                      <Button size="sm" onClick={() => void copyEnv(current().settings)}>
                        {copied() ? t('uiCopiedEnv') : t('uiCopyVpsEnv')}
                      </Button>
                    </div>
                  </div>
                </details>
              </>
            );
          }}
        </Show>
      </div>
    </SettingsPanel>
  );
}
