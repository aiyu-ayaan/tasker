import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initLocale } from '../../shared/i18n/index.js';
import '../styles.css';
import '../app.css';

void (async () => {
  await initLocale();
  const { Admin } = await import('./Admin.js');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Admin />
    </StrictMode>,
  );
})();
