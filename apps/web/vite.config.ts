import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, loadEnv } from 'vite';

// The API serves /api (and /cal). In development and preview they are proxied to API_TARGET.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const target = env.API_TARGET ?? 'http://localhost:3000';
  const proxy = { '/api': target, '/cal': target };
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        // The glob below already precaches the manifest icons; without this each was listed twice.
        includeManifestIcons: false,
        manifest: {
          name: 'PetCare',
          short_name: 'PetCare',
          description: 'Care for your pets together, online or offline.',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          // The light --bg of ui/tokens.css.
          background_color: '#f2f1ef',
          theme_color: '#f2f1ef',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: '/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/cal\//, /^\/e\//],
          globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
          // DEF-033: /e/sw-status.html is a diagnostic page; it must always come fresh from the server.
          globIgnores: ['e/**'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          importScripts: ['push-sw.js'],
        },
      }),
    ],
    resolve: {
      alias: [
        // Their default entries are ES5 or UMD builds; these are the same code as modern ES modules
        // (about 11 KB less for dexie, which also drops the UMD wrapper and its dual-package shim).
        { find: /^dexie$/, replacement: 'dexie/dist/modern/dexie.mjs' },
        { find: /^workbox-window$/, replacement: 'workbox-window/build/workbox-window.prod.mjs' },
      ],
    },
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
    build: { sourcemap: false },
  };
});
