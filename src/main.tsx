import './tokens.css'
import 'leaflet/dist/leaflet.css'
import './app.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import App from './App'

// Offline use on the web only: the Android app carries its files. An earlier app build did
// register one, which then kept serving that build's files: remove it.
if (!Capacitor.isNativePlatform()) void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
else void navigator.serviceWorker?.getRegistrations().then((all) => all.forEach((r) => void r.unregister()))

// In the app, the ward councillors come fresh from the council once a week (see councillors.ts).
if (Capacitor.isNativePlatform())
  void Promise.all([import('./lib/councillors'), import('./lib/native')]).then(([c, n]) =>
    c.refreshCouncillors(async () => (await n.Report.councillors()).xml).catch((e) => console.warn('Councillor list not refreshed:', e)),
  )

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
