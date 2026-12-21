import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { Dc1, type Dc1Transport } from './dc1'
import { timeFromName } from './time'

// The helmet camera, only in the Android app: a web page cannot join the camera's Wi-Fi.
export const hasHelmetCamera = Capacitor.isNativePlatform()

// The cameras the app knows: the Techalogic DC-1 (Wi-Fi DC-1_…) and the bayehngs H68A (CAMH68-…).
export type CameraKind = 'dc1' | 'h68'
export type CameraChoice = 'auto' | CameraKind
export const CAMERA_NAMES: Record<CameraKind, string> = { dc1: 'Techalogic DC-1', h68: 'bayehngs H68A' }

interface H68Photo {
  name: string // PICT0004.jpg
  folder: string // C:\PHOTO\
  size: number
  takenAt: number // ms, by the camera's clock (set from the phone's)
  ref: string // h68:20261221120218_PICT0004.jpg: the camera reuses names
}

interface Dc1CameraPlugin {
  connect(options: { timeoutMs: number }): Promise<{ connected: boolean; kind: CameraKind }>
  getChoice(): Promise<{ choice: CameraChoice }>
  setChoice(options: { choice: CameraChoice }): Promise<void>
  h68Status(options: { setClock?: boolean }): Promise<{ photos: number; videos: number }>
  h68Photos(): Promise<{ photos: H68Photo[] }>
  h68Download(options: { folder: string; name: string; size: number }): Promise<{ base64?: string; contentType?: string }>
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
  kind?: CameraKind // which camera, once connected
}

// A photo on the connected camera's card, whichever camera it is.
export interface CameraPhoto {
  name: string
  ref: string // kept as the sighting's source, so that it isn't fetched twice: dc1:<name> or h68:<time>_<name>
  takenAt?: Date
  download(): Promise<Blob>
}

// The source of a helmet photo from the live view's inbox (LiveActivity names them): as CameraPhoto.ref.
export const helmetRef = (file: string) => (file.startsWith('h68_') ? 'h68:' + file.slice(4) : 'dc1:' + file)

const fromBase64 = (b64: string, type: string) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type })

// The photos on the connected camera (the DC-1's both lenses: each photo is a pair, …A and …B).
export async function cameraPhotos(): Promise<CameraPhoto[]> {
  if (state.kind === 'h68') {
    const { photos } = await plugin.h68Photos()
    return photos.map((p) => ({
      name: p.name,
      ref: p.ref,
      takenAt: new Date(p.takenAt),
      download: async () => {
        const r = await plugin.h68Download({ folder: p.folder, name: p.name, size: p.size })
        return fromBase64(r.base64 ?? '', r.contentType || 'image/jpeg')
      },
    }))
  }
  return (await camera.photos('both')).map((f) => ({
    name: f.name,
    ref: 'dc1:' + f.name,
    takenAt: timeFromName(f.name),
    download: () => camera.download(f),
  }))
}

export const getCameraChoice = async (): Promise<CameraChoice> => (await plugin.getChoice()).choice
// Takes effect at once: if the app is looking for or joined the other camera, it starts over.
export async function setCameraChoice(choice: CameraChoice): Promise<void> {
  await plugin.setChoice({ choice })
  if (state.status !== 'off' && !stopped) {
    await plugin.disconnect().catch(() => {})
    stopHeartbeat()
    set({ status: 'off' })
    await connectHelmet()
  }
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

// Whether a camera has been joined before. The app (CameraLink.java) keeps its SSID and BSSID, both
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
    const { kind } = await plugin.connect({ timeoutMs: known() ? 15_000 : 120_000 })
    if (kind === 'h68') {
      localStorage.setItem(KNOWN, localStorage.getItem(KNOWN) ?? 'h68') // keep looking for it when it drops
      await plugin.h68Status({ setClock: true })
      set({ status: 'connected', kind })
      beat(() => plugin.h68Status({}))
      return
    }
    await camera.setClock()
    const mac = (await camera.mac()).toLowerCase()
    if (/^[0-9a-f]{12}$/.test(mac)) {
      localStorage.setItem(KNOWN, mac)
      await plugin.remember({ mac }) // lets the app rejoin a dropped link without Android's dialog
    }
    set({ status: 'connected', kind, firmware: await camera.firmware() })
    // Viidure sends one every 4 s; the camera may drop a silent client.
    beat(() => camera.heartbeat())
  } catch (e) {
    await plugin.disconnect().catch(() => {})
    fail((e as Error).message)
  }
}

function beat(ask: () => Promise<unknown>) {
  stopHeartbeat()
  heartbeat = setInterval(() => {
    ask().catch(async () => {
      if (state.status !== 'connected') return
      stopHeartbeat()
      await plugin.disconnect().catch(() => {})
      fail('The camera stopped answering.')
    })
  }, 4000)
}

export async function disconnectHelmet(): Promise<void> {
  stopped = true
  clearTimeout(retry)
  stopHeartbeat()
  await plugin.disconnect().catch(() => {})
  set({ status: 'off' })
}
