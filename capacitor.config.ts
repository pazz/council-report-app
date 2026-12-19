import type { CapacitorConfig } from '@capacitor/cli'

// The Android app: the same web app, plus the native Dc1Camera plugin that joins the helmet
// camera's Wi-Fi (android/app/src/main/java/io/github/pazz/cyclelane/Dc1CameraPlugin.java).
const config: CapacitorConfig = {
  appId: 'io.github.pazz.cyclelane',
  appName: 'Cycle lane',
  webDir: 'dist',
}

export default config
