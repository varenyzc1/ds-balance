import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Admin app is served under /admin; the site root belongs to the user portal.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:3001', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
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
