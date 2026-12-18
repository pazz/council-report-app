import { useEffect, useState } from 'react'

// An object URL for a Blob, made and freed inside one effect so a URL that is still shown is never
// revoked (a memoised URL was, under React's development double-mount, leaving broken images).
export function useObjectUrl(blob: Blob | null): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return
    const made = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is an external resource tied to this effect
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [blob])
  return blob ? url : undefined
}
