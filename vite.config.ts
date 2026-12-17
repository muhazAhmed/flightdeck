import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The client is a plain SPA; everything under /api and /ws belongs to Fastify.
// Two dev processes, one origin from the browser's point of view.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    /*
     * One React, always.
     *
     * Without this the bundler emitted `react/cjs/react.production.js` twice — once for the entry
     * graph and once for the lazily-imported terminal chunk — and the second copy's hook dispatcher
     * is always null, so the very first `useState` threw and the app rendered a blank page. Nothing
     * in the source is wrong; the duplicate is a resolution artefact, and this is its cure.
     */
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': fileURLToPath(new URL('./client', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url))
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5174', changeOrigin: true },
      // Webhooks are delivered to Fastify, but the editor shows the dev origin's URL — so a
      // delivery aimed at 5173 has to arrive at the same place as one aimed at 5174.
      '/hooks': { target: 'http://127.0.0.1:5174', changeOrigin: true },
      // SSE must not be buffered by the proxy.
      '/ws': { target: 'ws://127.0.0.1:5174', ws: true }
    }
  },
  build: { outDir: 'dist', emptyOutDir: true }
});
