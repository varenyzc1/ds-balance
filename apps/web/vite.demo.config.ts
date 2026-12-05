import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Static demo for GitHub Pages: the real portal and admin app, answering /api from an in-browser mock.
// DEMO_BASE is the path the site is served under, e.g. /ds-balance/ for https://<user>.github.io/ds-balance/.
const root = fileURLToPath(new URL('./demo', import.meta.url));
const outDir = fileURLToPath(new URL('./dist-demo', import.meta.url));
export default defineConfig({
  root,
  base: process.env.DEMO_BASE || '/',
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  plugins: [
    react(),
    {
      // GitHub Pages has no SPA fallback: serve the admin app for deep links like /admin/keys.
      name: 'demo-spa-fallback',
      closeBundle() {
        copyFileSync(`${outDir}/admin/index.html`, `${outDir}/404.html`);
      },
    },
  ],
  server: { port: 5175 },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: { portal: `${root}/index.html`, admin: `${root}/admin/index.html` },
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-vendor/'))
              return 'charts';
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/react-router'))
              return 'react';
          }
        },
      },
    },
  },
});
