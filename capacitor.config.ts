import type { CapacitorConfig } from '@capacitor/cli'

// The Android app: the same web app, plus native code for the helmet camera
// (android/app/src/main/java/io/github/pazz/councilreport/): Dc1Link joins the camera's Wi-Fi,
// Dc1CameraPlugin lets the web app talk to the camera, LiveActivity is the live view.
const config: CapacitorConfig = {
  appId: 'io.github.pazz.councilreport',
  appName: 'Cycle lane parking',
  webDir: 'dist',
}

export default config
