import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import netlify from '@netlify/vite-plugin'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // The lazily loaded Sky Map chunk (three.js) is ~700 kB before gzip
  build: { chunkSizeWarningLimit: 800 },
  plugins: [
    react(),
    netlify(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Astrovault',
        short_name: 'Astrovault',
        description: 'Astrophotography journal and gallery',
        theme_color: '#0a0e1a',
        background_color: '#0a0e1a',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg}'],
        runtimeCaching: [
          {
            // galaxy textures and star data (hashed names), kept after first use
            urlPattern: /\/assets\/.*\.(webp|bin)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'sky-assets', expiration: { maxEntries: 140 } }
          },
          {
            urlPattern: /^\/api\//,
            handler: 'NetworkFirst',
            options: { cacheName: 'api-cache', expiration: { maxEntries: 50, maxAgeSeconds: 300 } }
          }
        ]
      }
    })
  ]
})
