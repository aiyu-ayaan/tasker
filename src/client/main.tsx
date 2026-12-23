import './quickDev.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installBack } from './back.js';
import './styles.css';
import './app.css';
import { takeLinkKeys } from './keyring.js';
import { installLigatures } from './ligatures.js';
import { installPageLinks } from './pageLinks.js';
import { installTouchMenu } from './touchMenu.js';
import { syncUrl } from './url.js';
import { tx } from '../shared/i18n/index.js';

takeLinkKeys();
// The same page opened again with a key behind it: only that part of the address changes.
window.addEventListener('hashchange', () => takeLinkKeys() && location.reload());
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
