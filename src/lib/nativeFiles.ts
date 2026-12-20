import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

// The Android app's WebView can neither download nor use the Web Share API, so files go
// through Capacitor's Filesystem and Share plugins. Only loaded in the app (see download.ts).

const CHUNK = 3 * 256 * 1024 // a multiple of 3, so the base64 pieces join up

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

// Written in pieces: a backup of hundreds of photos must never be one string.
async function write(path: string, directory: Directory, blob: Blob): Promise<string> {
  await Filesystem.writeFile({ path, directory, data: await base64(blob.slice(0, CHUNK)), recursive: true })
  for (let i = CHUNK; i < blob.size; i += CHUNK) {
    await Filesystem.appendFile({ path, directory, data: await base64(blob.slice(i, i + CHUNK)) })
  }
  return (await Filesystem.getUri({ path, directory })).uri
}

// Into the phone's Download folder, where the council form's file picker finds it.
export async function saveToDownloads(filename: string, blob: Blob): Promise<void> {
  await write(`Download/${filename}`, Directory.ExternalStorage, blob)
}

// Into the app's cache, for handing to the council form or an email app; returns their URIs.
// The photos handed over last time are cleared first, so none lie about.
export async function writeShared(files: File[]): Promise<string[]> {
  await Filesystem.rmdir({ path: 'share', directory: Directory.Cache, recursive: true }).catch(() => {})
  const uris = []
  for (const f of files) uris.push(await write(`share/${f.name}`, Directory.Cache, f))
  return uris
}

export async function shareNative(files: File[], text?: { title?: string; text?: string }): Promise<'shared' | 'cancelled'> {
  const uris = []
  for (const f of files) uris.push(await write(`share/${f.name}`, Directory.Cache, f))
  try {
    await Share.share({ ...text, files: uris.length ? uris : undefined, dialogTitle: text?.title })
    return 'shared'
  } catch (e) {
    if (/cancel/i.test((e as Error).message)) return 'cancelled'
    throw e
  }
}
