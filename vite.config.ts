import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Der Client liegt in src/client und wird nach dist/client gebaut.
// Im Produktivbetrieb liefert der Hono-Server diese Dateien selbst aus,
// in der Entwicklung reicht Vite /api an den Server auf Port 3000 durch.
export default defineConfig({
  root: 'src/client',
  plugins: [
    react(),
    // The server answers `/admin` with the page of the panel; Vite only knows it with a slash behind it.
    {
      name: 'admin',
      configureServer: (s) =>
        void s.middlewares.use((req, _res, next) => {
          if (req.url === '/admin') req.url = '/admin/';
          next();
        }),
    },
    // Packed once here, so that the server does not do it again for every visitor.
    {
      name: 'gzip',
      apply: 'build',
      writeBundle: ({ dir }) => {
        for (const f of readdirSync(`${dir}/assets`).filter((x) => /\.(js|css|svg|json|wasm|ttf)$/.test(x))) {
          writeFileSync(`${dir}/assets/${f}.gz`, gzipSync(readFileSync(`${dir}/assets/${f}`), { level: 9 }));
        }
      },
    },
  ],
  // Excalidraw fragt diese Variable zur Laufzeit ab; ohne Wert bricht das Bündel.
  define: { 'process.env.IS_PREACT': JSON.stringify('false') },
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    rollupOptions: {
      input: ['index.html', 'admin/index.html'].map((f) => fileURLToPath(new URL(`./src/client/${f}`, import.meta.url))),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Mit Schrägstrich: ein bloßes '/api' finge auch die Quelldatei /api.ts ab.
      '/api/': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      // Exactly this path: a plain '/live' would also take the source files `live.ts` and `liveSocket.ts`.
      '^/live(\\?|$)': {
        target: 'http://localhost:3000',
        ws: true,
      },
      '/mcp': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
