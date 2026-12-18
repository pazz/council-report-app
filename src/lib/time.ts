// When a picture was taken: the time in a dashcam-stills file name
// (2026-03-04_08-15-02.jpg) or a DC-1 file name (20260304081502_000123A), then the
// EXIF DateTimeOriginal, then the file's modification time. Location from EXIF GPS if present.
export interface PhotoInfo {
  takenAt: Date
  lat?: number
  lon?: number
  guessed: boolean // no time in the name or EXIF: the file date may be when it was copied
}

const NAMES = [/(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)/, /(?:^|\D)(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)_\d+[AB]?/]

export function timeFromName(name: string): Date | undefined {
  for (const re of NAMES) {
    const m = name.match(re)
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  }
}

// Reads DateTimeOriginal and GPS from a JPEG's EXIF block; returns {} for anything else.
export function readExif(buf: ArrayBuffer): { takenAt?: Date; lat?: number; lon?: number } {
  const v = new DataView(buf)
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {}
  let p = 2
  while (p + 4 < v.byteLength) {
    const marker = v.getUint16(p)
    const len = v.getUint16(p + 2)
    if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) return readTiff(v, p + 10)
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break
    p += 2 + len
  }
  return {}
}

function readTiff(v: DataView, t: number) {
  const le = v.getUint16(t) === 0x4949
  const u16 = (o: number) => v.getUint16(t + o, le)
  const u32 = (o: number) => v.getUint32(t + o, le)
  const ifd = (o: number) => {
    const tags = new Map<number, number>() // tag -> offset of its value (or of the inline value)
    for (let i = 0, n = u16(o); i < n; i++) {
      const e = o + 2 + i * 12
      const count = u32(e + 4)
      const size = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][u16(e + 2)] * count
      tags.set(u16(e), size > 4 ? u32(e + 8) : e + 8)
    }
    return tags
  }
  const text = (o: number, n: number) => String.fromCharCode(...new Uint8Array(v.buffer, t + o, n))
  const rational = (o: number) => u32(o) / u32(o + 4)
  const out: { takenAt?: Date; lat?: number; lon?: number } = {}
  try {
    const root = ifd(u32(4))
    const exif = root.has(0x8769) ? ifd(u32(root.get(0x8769)!)) : new Map()
    const dto = exif.get(0x9003)
    const m = dto !== undefined && text(dto, 19).match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/)
    if (m) out.takenAt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
    if (root.has(0x8825)) {
      const gps = ifd(u32(root.get(0x8825)!))
      const deg = (o: number) => rational(o) + rational(o + 8) / 60 + rational(o + 16) / 3600
      if (gps.has(2) && gps.has(4)) {
        out.lat = deg(gps.get(2)!) * (text(gps.get(1)!, 1) === 'S' ? -1 : 1)
        out.lon = deg(gps.get(4)!) * (text(gps.get(3)!, 1) === 'W' ? -1 : 1)
        if (!Number.isFinite(out.lat) || !Number.isFinite(out.lon)) {
          delete out.lat
          delete out.lon
        }
      }
    }
  } catch {
    // A damaged EXIF block: keep whatever was read.
  }
  return out
}

export async function photoInfo(file: File): Promise<PhotoInfo> {
  const exif = readExif(await file.slice(0, 128 * 1024).arrayBuffer())
  const known = timeFromName(file.name) ?? exif.takenAt
  return { takenAt: known ?? new Date(file.lastModified), lat: exif.lat, lon: exif.lon, guessed: !known }
}
