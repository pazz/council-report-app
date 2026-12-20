/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'

// Shown in Settings: the commit and the day of the build.
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    return 'unknown'
  }
})()

// The web side of the Android app: Capacitor serves dist/ from the app's own files.
export default defineConfig({
  define: { APP_VERSION: JSON.stringify(`${commit}, built ${new Date().toISOString().slice(0, 10)}`) },
  test: { include: ['src/**/*.test.ts'] },
  plugins: [react()],
})
