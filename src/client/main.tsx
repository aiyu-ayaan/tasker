import './quickDev.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initLocale, tx } from '../shared/i18n/index.js';
import './styles.css';
import './app.css';

void (async () => {
  await initLocale();
  const [
    { App },
    { installBack },
    { installLigatures },
    { installPageLinks },
    { installTouchMenu },
    { syncUrl },
    { syncTabs },
  ] = await Promise.all([
    import('./App.js'),
    import('./back.js'),
    import('./ligatures.js'),
    import('./pageLinks.js'),
    import('./touchMenu.js'),
    import('./url.js'),
    import('./tabs.js'),
  ]);
  installBack();
  syncUrl();
  syncTabs();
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
