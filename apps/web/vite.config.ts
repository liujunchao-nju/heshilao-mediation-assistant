import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8788';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        timeout: 130_000,
        proxyTimeout: 130_000,
      },
      '/health': {
        target: apiTarget,
        changeOrigin: true,
        timeout: 10_000,
        proxyTimeout: 10_000,
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        timeout: 130_000,
        proxyTimeout: 130_000,
      },
      '/health': {
        target: apiTarget,
        changeOrigin: true,
        timeout: 10_000,
        proxyTimeout: 10_000,
      },
    },
  },
});
