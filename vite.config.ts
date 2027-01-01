import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const base = process.env.BASE_PATH || './'

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'data/peaks-tw.json'],
      manifest: {
        name: '望山 Wangshan — 台灣 AR 認山頭',
        short_name: '望山',
        description: '開源、低耗電台灣 AR 認山頭 PWA，支援 PeakVisor 膠囊與極簡山岳海報風格 IG 質感出圖',
        theme_color: '#0b0f12',
        background_color: '#0b0f12',
        display: 'standalone',
        orientation: 'any',
        lang: 'zh-Hant',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,bin,html,svg,png,json,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'dem-terrarium-tiles',
              expiration: {
                maxEntries: 320,
                maxAgeSeconds: 60 * 60 * 24 * 14,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  worker: {
    format: 'es',
  },
})
