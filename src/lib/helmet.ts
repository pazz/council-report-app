import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { Dc1, type Dc1Transport } from './dc1'

// The helmet camera, only in the Android app: a web page cannot join the camera's Wi-Fi.
export const hasHelmetCamera = Capacitor.isNativePlatform()

interface Dc1CameraPlugin {
  connect(options: { timeoutMs: number }): Promise<{ connected: boolean }>
  remember(options: { mac: string }): Promise<void>
  disconnect(): Promise<void>
  get(options: { path: string; binary?: boolean; timeoutMs?: number }): Promise<{ text?: string; base64?: string; contentType?: string }>
  addListener(event: 'state', listener: (s: { connected: boolean }) => void): Promise<PluginListenerHandle>
}

const plugin = registerPlugin<Dc1CameraPlugin>('Dc1Camera')

const transport: Dc1Transport = {
  get: async (path) => (await plugin.get({ path })).text ?? '',
  async download(path) {
    const r = await plugin.get({ path, binary: true, timeoutMs: 60_000 })
    const bytes = Uint8Array.from(atob(r.base64 ?? ''), (c) => c.charCodeAt(0))
    return new Blob([bytes], { type: r.contentType || 'application/octet-stream' })
  },
}

export const camera = new Dc1(transport)

export interface HelmetState {
  status: 'off' | 'connecting' | 'connected' | 'failed'
  message?: string
  firmware?: string
}

let state: HelmetState = { status: 'off' }
const listeners = new Set<() => void>()
const set = (next: HelmetState) => {
  state = next
  listeners.forEach((l) => l())
}

export function useHelmet(): HelmetState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  )
}

// Whether a camera has been joined before. The app (Dc1Link.java) keeps its SSID and BSSID, both
// from its MAC address, and joins it again without Android's dialog.
const KNOWN = 'dc1-camera'
const known = () => localStorage.getItem(KNOWN) !== null

let heartbeat: ReturnType<typeof setInterval> | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let listening = false
let stopped = false // the user pressed Disconnect
let paused = false // let go while the app is in the background

// In the background the web app lets go of the camera (the live view holds it on its own), and
// joins again when it comes back.
function onVisibility() {
  if (document.hidden) {
    if (state.status === 'off' || stopped) return
    paused = true
    clearTimeout(retry)
    stopHeartbeat()
    void plugin.disconnect().catch(() => {})
    set({ status: 'off' })
  } else if (paused) {
    paused = false
    void connectHelmet()
  }
}

function stopHeartbeat() {
  clearInterval(heartbeat)
  heartbeat = undefined
}

// The camera switches its Wi-Fi off a minute after the last phone leaves, and on again at a
// button press. Once it is known, keep looking for it quietly (Android asks nothing for a
// camera the user approved), so that switching it on is all it takes.
function fail(message: string) {
  stopHeartbeat()
  set({ status: 'failed', message })
  clearTimeout(retry)
  if (known() && !stopped) retry = setTimeout(() => void connectHelmet(), 10_000)
}

export async function connectHelmet(): Promise<void> {
  if (!hasHelmetCamera || state.status === 'connecting' || state.status === 'connected') return
  clearTimeout(retry)
  if (document.hidden) {
    // Not while the app is in the background: look again when it comes back.
    document.addEventListener('visibilitychange', () => void connectHelmet(), { once: true })
    return
  }
  stopped = false
  set({ status: 'connecting', message: state.message })
  if (!listening) {
    listening = true
    document.addEventListener('visibilitychange', onVisibility)
    void plugin.addListener('state', ({ connected }) => {
      if (!connected && state.status === 'connected') fail('Lost the camera’s Wi-Fi.')
    })
  }
  try {
    await plugin.connect({ timeoutMs: known() ? 15_000 : 120_000 })
    await camera.setClock()
    const mac = (await camera.mac()).toLowerCase()
    if (/^[0-9a-f]{12}$/.test(mac)) {
      localStorage.setItem(KNOWN, mac)
      await plugin.remember({ mac }) // lets the app rejoin a dropped link without Android's dialog
    }
    set({ status: 'connected', firmware: await camera.firmware() })
    // Viidure sends one every 4 s; the camera may drop a silent client.
    stopHeartbeat()
    heartbeat = setInterval(() => {
      camera.heartbeat().catch(async () => {
        if (state.status !== 'connected') return
        stopHeartbeat()
        await plugin.disconnect().catch(() => {})
        fail('The camera stopped answering.')
      })
    }, 4000)
  } catch (e) {
    await plugin.disconnect().catch(() => {})
    fail((e as Error).message)
  }
}

export async function disconnectHelmet(): Promise<void> {
  stopped = true
  clearTimeout(retry)
  stopHeartbeat()
  await plugin.disconnect().catch(() => {})
  set({ status: 'off' })
}
