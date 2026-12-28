import { ErrorBoundary } from 'solid-js';
import { Route, Router } from '@solidjs/router';
import { Layout } from './Layout';
import { HomePage } from './HomePage';
import { HealthPage } from './HealthPage';
import { NotFoundPage } from './NotFoundPage';
import { StateView } from '../components/StateView';

export function App() {
  return (
    <ErrorBoundary
      fallback={(err, reset) => (
        <main class="mx-auto flex min-h-screen max-w-2xl items-center px-4 py-12">
          <StateView
            kind="error"
            title="Application crashed"
            description={
              err instanceof Error
                ? err.message
                : 'An unexpected rendering error occurred. Try reloading the view.'
            }
            onRetry={reset}
          />
        </main>
      )}
    >
      <Router root={Layout}>
        <Route path="/" component={HomePage} />
        <Route path="/health" component={HealthPage} />
        <Route path="*paramName" component={NotFoundPage} />
      </Router>
    </ErrorBoundary>
  );
}
