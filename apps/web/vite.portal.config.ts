import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
// User portal: same components and API server as the admin app; separate entry, dev port and build output.
export default defineConfig({
  root: fileURLToPath(new URL('./portal', import.meta.url)),
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:3001', changeOrigin: true },
    },
  },
  build: {
    outDir: fileURLToPath(new URL('./dist-portal', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-vendor/'))
              return 'charts';
            if (id.includes('/react/') || id.includes('/react-dom/')) return 'react';
          }
        },
      },
    },
  },
});
