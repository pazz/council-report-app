import { Capacitor } from '@capacitor/core'
import { download } from './download'

// Chrome refuses a share of more than 10 files (or 50 MB); bigger batches are saved instead.
const MAX_SHARED_FILES = 10

// Hands files (and text) to another app through the share sheet. When that is impossible the
// files are saved to Downloads, and any text is still shared on its own.
export async function shareFiles(files: File[], text?: { title?: string; text?: string }): Promise<'shared' | 'saved' | 'cancelled'> {
  if (Capacitor.isNativePlatform()) {
    const { shareNative } = await import('./nativeFiles')
    // Without text this is the council form's "save the photos": into Downloads, for its file picker.
    if (!text) {
      for (const f of files) await download(f.name, f, f.type)
      return 'saved'
    }
    return shareNative(files, text)
  }
  if (files.length <= MAX_SHARED_FILES && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, ...text })
      return 'shared'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
    }
  }
  for (const f of files) await download(f.name, f, f.type)
  if (text && navigator.share) await navigator.share(text).catch(() => {})
  return 'saved'
}

export const copy = (text: string) => navigator.clipboard.writeText(text)
