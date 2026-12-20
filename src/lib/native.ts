import { Capacitor, registerPlugin } from '@capacitor/core'

// The helmet camera plugin, only present in the Android app (android/.../Dc1Plugin.java).
interface InboxItem {
  path: string
  takenAt: string
  source: 'helmet' | 'phone'
  lat?: number
  lon?: number
}
export interface LiveOptions {
  startInLive: boolean // open the live view when the app starts
  // edges: picture on the whole screen, pads beside it; beside: a column of pads; pages: music on a second page
  layout: 'edges' | 'beside' | 'pages'
  upright: 'sides' | 'rows' // edges layout upright: pads at the sides (full height) or in rows at top and bottom
  songSeconds: number // edges layout: how long the song name shows after a change; 0 never
}
interface Dc1Plugin {
  openLive(): Promise<void>
  getLiveOptions(): Promise<LiveOptions>
  setLiveOptions(o: Partial<LiveOptions>): Promise<void>
  inbox(): Promise<{ items: InboxItem[] }>
  remove(o: { paths: string[] }): Promise<void>
}

export const isNative = Capacitor.isNativePlatform()
export const Dc1 = registerPlugin<Dc1Plugin>('Dc1')

// Moves photos taken in the live view into the database; each is deleted from the inbox only once saved.
// One import at a time: the app starts one on opening and another on coming back to the front.
let running: Promise<number> | undefined
export function importInbox(save: (photo: Blob, item: InboxItem) => Promise<unknown>): Promise<number> {
  running ??= importAll(save).finally(() => (running = undefined))
  return running
}

async function importAll(save: (photo: Blob, item: InboxItem) => Promise<unknown>): Promise<number> {
  const { items } = await Dc1.inbox()
  for (const item of items) {
    const photo = await (await fetch(Capacitor.convertFileSrc(item.path))).blob()
    await save(photo, item)
    await Dc1.remove({ paths: [item.path] })
  }
  return items.length
}

// Reports from the app (android/.../ReportPlugin.java). files: URIs from writeShared (nativeFiles.ts).
interface ReportPlugin {
  // The council's form, filled in inside the app: fields are [start of the form's label, value].
  // The user checks it and submits; submitted says whether the thank-you page came up.
  // url: another council or police page (default the parking form); hint: the first line shown above it.
  councilForm(o: { url?: string; fields: [string, string][]; files: string[]; hint?: string }): Promise<{ submitted: boolean }>
  // The letter handed to an email app with recipients, subject, text and photos.
  email(o: { to: string[]; cc?: string[]; subject: string; text: string; files: string[] }): Promise<void>
  // The council's list of ward councillors (ModernGov XML), fetched natively: it allows no browser.
  councillors(): Promise<{ xml: string }>
}
export const Report = registerPlugin<ReportPlugin>('Report')
