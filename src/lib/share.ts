import { download } from './download'

// Hands files (and text) to another app through the share sheet, or saves them where sharing is missing.
// Returns false if the user cancelled.
export async function shareFiles(files: File[], text?: { title?: string; text?: string }): Promise<boolean> {
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, ...text })
      return true
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false
      throw e
    }
  }
  for (const f of files) download(f.name, f, f.type)
  return true
}

export const copy = (text: string) => navigator.clipboard.writeText(text)
