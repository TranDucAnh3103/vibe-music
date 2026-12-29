import { localizeError, locale, t } from '../lib/i18n';
import { createEffect, For, Show, createSignal, onMount } from 'solid-js';
import { ApiError, apiFetch } from '../lib/http';
import { Button } from '../components/Button';
import { StateView } from '../components/StateView';
import { StatusBadge, type StatusTone } from '../components/StatusBadge';
import { RefreshIcon } from '../components/Icons';

interface HealthzPayload {
  status: string;
}

interface ReadyzPayload {
  status: string;
  dependencies: Record<string, string>;
}

interface ProbeSnapshot {
  healthzOk: boolean;
  healthzStatus: number;
  healthzMs: number;
  readyzStatus: number;
  readyzMs: number;
  overall: string;
  dependencies: Array<{ name: string; state: string }>;
  checkedAt: Date;
  requestId: string;
}

function dependencyTone(state: string): StatusTone {
  switch (state) {
    case 'ok':
      return 'ok';
    case 'degraded':
    case 'disabled':
      return 'warn';
    default:
      return 'error';
  }
}

function dependencyLabel(state: string): string {
  switch (state) {
    case 'ok':
      return t('healthHealthy');
    case 'degraded':
      return t('healthDegraded');
    case 'disabled':
      return t('healthNotConfigured');
    case 'shutting_down':
      return t('healthShuttingDown');
    default:
      return t('healthError');
  }
}

export function HealthPage() {
  const [snapshot, setSnapshot] = createSignal<ProbeSnapshot | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<ApiError | null>(null);

  const runChecks = async () => {
    setLoading(true);
    setError(null);

    try {
      const [live, ready] = await Promise.all([
        apiFetch<HealthzPayload>('/healthz'),
        apiFetch<ReadyzPayload>('/readyz', {}, { allowStatuses: [503] }),
      ]);

      const depEntries = Object.entries(ready.data.dependencies ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      );

      setSnapshot({
        healthzOk: live.status === 200 && live.data.status === 'ok',
        healthzStatus: live.status,
        healthzMs: live.durationMs,
        readyzStatus: ready.status,
        readyzMs: ready.durationMs,
        overall: ready.data.status,
        dependencies: depEntries.map(([name, state]) => ({ name, state })),
        checkedAt: new Date(),
        requestId: ready.requestId,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err);
      } else {
        setError(
          new ApiError({
            status: 0,
            code: 'UNKNOWN_ERROR',
            message: err instanceof Error ? err.message : 'Health probe failed unexpectedly.',
            isNetworkError: true,
          }),
        );
      }
      setSnapshot(null);
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => { document.title = `${t('uiSystemHealth')} | Vibe Music`; });

  onMount(() => {
    void runChecks();
  });

  const isOfflineError = () => {
    const err = error();
    if (!err) return false;
    return err.isNetworkError || (typeof navigator !== 'undefined' && !navigator.onLine);
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="glass-panel flex flex-wrap items-start justify-between gap-4 rounded-3xl p-5 sm:p-6">
        <div class="flex flex-col gap-1.5">
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            {t('uiSystemHealth')}
          </h1>
          <p class="text-sm text-[var(--color-text-muted)]">
            {t('liveProbeDescription')}
          </p>
        </div>

        <Button variant="secondary" disabled={loading()} onClick={() => void runChecks()}>
          <RefreshIcon class="h-4 w-4" />
          <span>{loading() ? t('uiChecking') : t('uiRefreshProbes')}</span>
        </Button>
      </div>

      <Show when={loading() && !snapshot()}>
        <StateView
          kind="loading"
          title={t('uiCheckingBackendHealth')}
          description={t('uiRequestingLiveStatusFromHealthzAndReadyz')}
        />
      </Show>

      <Show when={error()}>
        {(err) => (
          <StateView
            kind={isOfflineError() ? 'offline' : 'error'}
            title={isOfflineError() ? t('uiBackendUnreachable') : t('uiHealthProbeFailed')}
            description={
              isOfflineError()
                ? t('uiCouldNotReachTheGoBackendServer')
                : `${localizeError(err().message)} (${err().code})`
            }
            requestId={err().requestId}
            onRetry={() => void runChecks()}
          />
        )}
      </Show>

      <Show when={snapshot()}>
        {(data) => (
          <div class="flex flex-col gap-6">
            <div class="glass-panel flex flex-wrap items-center gap-6 rounded-2xl px-6 py-4">
              <div class="flex flex-col gap-1">
                <span class="text-xs text-[var(--color-text-muted)]">{t('uiLivenessHealthz')}</span>
                <div class="flex items-center gap-2">
                  <StatusBadge
                    tone={data().healthzOk ? 'ok' : 'error'}
                    label={`HTTP ${data().healthzStatus}`}
                  />
                  <span class="tabular-nums font-mono text-xs text-[var(--color-text-muted)]">
                    {data().healthzMs} ms
                  </span>
                </div>
              </div>

              <div class="flex flex-col gap-1">
                <span class="text-xs text-[var(--color-text-muted)]">{t('uiReadinessReadyz')}</span>
                <div class="flex items-center gap-2">
                  <StatusBadge
                    tone={data().readyzStatus === 200 ? 'ok' : 'error'}
                    label={data().overall === 'ready' ? t('uiReady') : t('uiNotReady')}
                  />
                  <span class="tabular-nums font-mono text-xs text-[var(--color-text-muted)]">
                    HTTP {data().readyzStatus} &middot; {data().readyzMs} ms
                  </span>
                </div>
              </div>

              <div class="flex flex-col gap-1 sm:ml-auto">
                <span class="text-xs text-[var(--color-text-muted)]">{t('uiLastChecked')}</span>
                <span class="tabular-nums text-xs font-medium text-[var(--color-text)]">
                  {data().checkedAt.toLocaleTimeString(locale())}
                </span>
              </div>
            </div>

            <div class="glass-panel no-scrollbar overflow-x-auto rounded-2xl">
              <table class="w-full border-collapse text-left text-sm">
                <caption class="border-b border-[var(--color-glass-border)] px-6 py-3.5 text-left text-sm font-semibold text-[var(--color-text)]">
                  {t('uiDependencyStatus')}
                </caption>
                <thead>
                  <tr class="border-b border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)] text-xs font-medium text-[var(--color-text-muted)]">
                    <th scope="col" class="px-6 py-2.5">
                      {t('uiComponent')}
                    </th>
                    <th scope="col" class="px-6 py-2.5">
                      {t('uiState')}
                    </th>
                    <th scope="col" class="px-6 py-2.5">
                      {t('uiRawValue')}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[var(--color-glass-border)]/70">
                  <For each={data().dependencies}>
                    {(dep) => (
                      <tr>
                        <th scope="row" class="px-6 py-3.5 font-medium text-[var(--color-text)]">
                          {dep.name}
                        </th>
                        <td class="px-6 py-3.5">
                          <StatusBadge
                            tone={dependencyTone(dep.state)}
                            label={dependencyLabel(dep.state)}
                          />
                        </td>
                        <td class="px-6 py-3.5 font-mono text-xs text-[var(--color-text-muted)]">
                          {dep.state}
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
