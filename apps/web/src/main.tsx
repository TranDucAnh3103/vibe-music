import { render } from 'solid-js/web';
import './design-system/tokens.css';
import { App } from './app/App';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root mount element #root not found.');
}

render(() => <App />, root);
