import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.BASE_PATH || '/luna-gallery/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png', 'art/mascot-day.webp', 'art/mascot-secret.webp', 'art/mascot-day.png', 'art/mascot-secret.png'],
      manifest: {
        name: 'Luna Vault — แกลเลอรีส่วนตัวเข้ารหัส',
        short_name: 'Luna Vault',
        description: 'แกลเลอรีภาพส่วนตัวเข้ารหัส AES-256-GCM พร้อมห้องลับและสไลด์โชว์เพลงคลอ',
        theme_color: '#FAF8F4',
        background_color: '#FAF8F4',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,webp,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024
      }
    })
  ],
  build: {
    target: ['es2020', 'safari15', 'chrome80'],
    sourcemap: false
  }
});
