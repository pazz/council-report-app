/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The web side of the Android app: Capacitor serves dist/ from the app's own files.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
  plugins: [react()],
})
