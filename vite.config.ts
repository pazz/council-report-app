/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Served from /council-report-app/ on GitHub Pages (the Pages workflow sets BASE_PATH).
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  test: { include: ['src/**/*.test.ts'] },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered in main.tsx, and not in the Android app, whose files are local
      manifest: {
        name: 'Cycle lane parking',
        short_name: 'Cycle lane',
        description: 'Photograph cars parked in cycle lanes and report them to Liverpool City Council and ward councillors.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#f6f3ec',
        theme_color: '#2c5f4f',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
