import { Capacitor } from '@capacitor/core'

// Saves content as a file: in the browser through a temporary link, the only way a web page
// can; in the Android app into the Download folder.
export async function download(filename: string, content: string | Blob, mime: string): Promise<void> {
  const file = new File([content], filename, { type: mime })
  if (Capacitor.isNativePlatform()) {
    const { saveToDownloads } = await import('./nativeFiles')
    return saveToDownloads(filename, file)
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
