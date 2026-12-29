import './quickDev.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initLocale, tx } from '../shared/i18n/index.js';
import { installBack } from './back.js';
import './styles.css';
import './app.css';
import { installLigatures } from './ligatures.js';
import { installPageLinks } from './pageLinks.js';
import { installTouchMenu } from './touchMenu.js';
import { syncUrl } from './url.js';

void (async () => {
  await initLocale();
  const { App } = await import('./App.js');
  installBack();
  syncUrl();
  installLigatures();
  installPageLinks();
  installTouchMenu();

  const root = document.getElementById('root');
  if (!root) throw new Error(tx('main.rootIsMissing'));

  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
})();
