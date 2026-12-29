import { A } from '@solidjs/router';
import { Show, createResource, createSignal } from 'solid-js';
import { UploadIcon } from '../../components/Icons';
import { Button } from '../../components/Button';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { fetchImports, setImportQueuePaused } from '../import/importApi';
import { SettingsFeedback, SettingsPanel, type SettingsNotice } from './SettingsPanel';

export function ImportQueueSettings() {
  const auth = useAuth();
  const [summary, { mutate, refetch }] = createResource(async () => {
    try {
      return (await fetchImports(1)).summary ?? null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = createSignal(false);
  const [notice, setNotice] = createSignal<SettingsNotice>();

  const toggleQueue = async () => {
    const csrf = auth.csrfToken();
    const current = summary();
    if (!csrf || !current || busy() || summary.loading) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const paused = await setImportQueuePaused(!current.paused, csrf);
      mutate({ ...current, paused });
      setNotice({ tone: 'ok', text: t(paused ? 'importQueuePausedToast' : 'importQueueResumedToast') });
      await refetch();
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : t('authError') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsPanel id="settings-imports" title={t('settingsImportControls')} description={t('settingsImportControlsDescription')}
      icon={<UploadIcon class="size-5" />}>
      <div class="grid gap-3">
        <Show when={summary()} fallback={<p class="text-sm text-[var(--color-text-muted)]">
          {t(summary.loading ? 'uiRefreshing' : 'settingsImportUnavailable')}
        </p>}>
          {(details) => (
            <dl class="grid grid-cols-3 gap-2">
              <div class="glass-pill rounded-xl p-2.5">
                <dt class="text-xs text-[var(--color-text-muted)]">{t('settingsImportQueued')}</dt>
                <dd class="text-lg font-semibold tabular-nums">{details().queued}</dd>
              </div>
              <div class="glass-pill rounded-xl p-2.5">
                <dt class="text-xs text-[var(--color-text-muted)]">{t('settingsImportActive')}</dt>
                <dd class="text-lg font-semibold tabular-nums">{details().active}</dd>
              </div>
              <div class="glass-pill rounded-xl p-2.5">
                <dt class="text-xs text-[var(--color-text-muted)]">{t('settingsImportFailed')}</dt>
                <dd class="text-lg font-semibold tabular-nums">{details().failed}</dd>
              </div>
            </dl>
          )}
        </Show>
        <div class="mobile-control-row flex flex-wrap items-center gap-2">
          <Show when={summary()}>
            <Button size="sm" disabled={busy() || summary.loading} onClick={() => void toggleQueue()}>
              {t(summary()?.paused ? 'importResumeQueue' : 'importPauseQueue')}
            </Button>
          </Show>
          <Button size="sm" variant="ghost" disabled={busy() || summary.loading} onClick={() => void refetch()}>{t('storageFilesRefresh')}</Button>
          <A href="/import" class="glass-pill inline-flex min-h-11 items-center rounded-full px-3 text-sm">{t('settingsImportOpen')}</A>
        </div>
        <Show when={notice()}>{(message) => <SettingsFeedback {...message()} />}</Show>
      </div>
    </SettingsPanel>
  );
}
