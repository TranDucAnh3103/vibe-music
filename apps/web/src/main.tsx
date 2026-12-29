import { render } from 'solid-js/web';
import { App } from './app/App';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root mount element #root not found.');
}

// The standalone launch screen is styled in index.html. Keep the app
// stylesheet off the first-paint path, then mount the app as soon as it loads.
const mountApp = () => render(() => <App />, root);
void import('./design-system/tokens.css').then(mountApp, (error: unknown) => {
  console.error('App stylesheet failed to load:', error);
  mountApp();
});
