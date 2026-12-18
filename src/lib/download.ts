// Saves content as a file through a temporary link, the only way a web page can.
export function download(filename: string, content: string | Blob, mime: string) {
  const url = URL.createObjectURL(new File([content], filename, { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
