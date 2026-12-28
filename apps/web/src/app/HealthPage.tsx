import { For, Show, createSignal, onMount } from 'solid-js';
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
  checkedAt: string;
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
      return 'Healthy';
    case 'degraded':
      return 'Degraded';
    case 'disabled':
      return 'Not configured';
    case 'shutting_down':
      return 'Shutting down';
    default:
      return 'Error';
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
        checkedAt: new Date().toLocaleTimeString(),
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

  onMount(() => {
    document.title = 'System Health | MyPop-music';
    void runChecks();
  });

  const isOfflineError = () => {
    const err = error();
    if (!err) return false;
    return err.isNetworkError || (typeof navigator !== 'undefined' && !navigator.onLine);
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border)] pb-5">
        <div class="flex flex-col gap-1.5">
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
          >
            System Health
          </h1>
          <p class="text-sm text-[var(--color-text-muted)]">
            Live probe of <code class="font-mono text-xs">/healthz</code> (liveness) and{' '}
            <code class="font-mono text-xs">/readyz</code> (readiness) endpoints.
          </p>
        </div>

        <Button
          variant="secondary"
          disabled={loading()}
          onClick={() => void runChecks()}
        >
          <RefreshIcon class="h-4 w-4" />
          <span>{loading() ? 'Checking…' : 'Refresh probes'}</span>
        </Button>
      </div>

      <Show when={loading() && !snapshot()}>
        <StateView
          kind="loading"
          title="Checking backend health"
          description="Requesting live status from /healthz and /readyz with caching disabled."
        />
      </Show>

      <Show when={error()}>
        {(err) => (
          <StateView
            kind={isOfflineError() ? 'offline' : 'error'}
            title={isOfflineError() ? 'Backend unreachable' : 'Health probe failed'}
            description={
              isOfflineError()
                ? 'Could not reach the Go backend server. Confirm the server is running or check your network connection.'
                : `${err().message} (${err().code})`
            }
            requestId={err().requestId}
            onRetry={() => void runChecks()}
          />
        )}
      </Show>

      <Show when={snapshot()}>
        {(data) => (
          <div class="flex flex-col gap-6">
            <div class="flex flex-wrap items-center gap-6 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-4">
              <div class="flex flex-col gap-1">
                <span class="text-xs text-[var(--color-text-muted)]">Liveness (/healthz)</span>
                <div class="flex items-center gap-2">
                  <StatusBadge
                    tone={data().healthzOk ? 'ok' : 'error'}
                    label={data().healthzOk ? `HTTP ${data().healthzStatus}` : `HTTP ${data().healthzStatus}`}
                  />
                  <span class="tabular-nums font-mono text-xs text-[var(--color-text-muted)]">
                    {data().healthzMs} ms
                  </span>
                </div>
              </div>

              <div class="flex flex-col gap-1">
                <span class="text-xs text-[var(--color-text-muted)]">Readiness (/readyz)</span>
                <div class="flex items-center gap-2">
                  <StatusBadge
                    tone={data().readyzStatus === 200 ? 'ok' : 'error'}
                    label={data().overall === 'ready' ? 'Ready' : 'Not Ready'}
                  />
                  <span class="tabular-nums font-mono text-xs text-[var(--color-text-muted)]">
                    HTTP {data().readyzStatus} &middot; {data().readyzMs} ms
                  </span>
                </div>
              </div>

              <div class="flex flex-col gap-1 sm:ml-auto">
                <span class="text-xs text-[var(--color-text-muted)]">Last checked</span>
                <span class="tabular-nums text-xs font-medium text-[var(--color-text)]">
                  {data().checkedAt}
                </span>
              </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
              <table class="w-full border-collapse text-left text-sm">
                <caption class="border-b border-[var(--color-border)] px-5 py-3 text-left text-sm font-semibold text-[var(--color-text)]">
                  Dependency Status
                </caption>
                <thead>
                  <tr class="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)]/60 text-xs font-medium text-[var(--color-text-muted)]">
                    <th scope="col" class="px-5 py-2.5">
                      Component
                    </th>
                    <th scope="col" class="px-5 py-2.5">
                      State
                    </th>
                    <th scope="col" class="px-5 py-2.5">
                      Raw value
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[var(--color-border)]">
                  <For each={data().dependencies}>
                    {(dep) => (
                      <tr>
                        <th scope="row" class="px-5 py-3 font-medium text-[var(--color-text)]">
                          {dep.name}
                        </th>
                        <td class="px-5 py-3">
                          <StatusBadge
                            tone={dependencyTone(dep.state)}
                            label={dependencyLabel(dep.state)}
                          />
                        </td>
                        <td class="px-5 py-3 font-mono text-xs text-[var(--color-text-muted)]">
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
