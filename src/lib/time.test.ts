import { expect, test } from 'vitest'
import { photoInfo, readExif, timeFromName } from './time'

test('times from dashcam-stills and DC-1 file names', () => {
  expect(timeFromName('2026-03-04_08-15-02.jpg')).toEqual(new Date(2026, 2, 4, 8, 15, 2))
  expect(timeFromName('20261216173005_000123A.MP4')).toEqual(new Date(2026, 11, 16, 17, 30, 5))
  expect(timeFromName('IMG_1234.jpg')).toBeUndefined()
})

// A minimal big-endian JPEG/EXIF: DateTimeOriginal and a GPS position of 53°24'N, 2°59'24"W.
function jpegWithExif(): ArrayBuffer {
  const tiff = new DataView(new ArrayBuffer(178))
  let o = 0
  const put = (size: 2 | 4, ...values: number[]) => {
    for (const x of values) {
      if (size === 2) tiff.setUint16(o, x)
      else tiff.setUint32(o, x)
      o += size
    }
  }
  // An IFD entry: tag, type, count (16, 16, 32 bits) and a 32-bit value or offset.
  const entry = (tag: number, type: number, count: number, value: number) => {
    put(2, tag, type)
    put(4, count, value)
  }
  put(2, 0x4d4d, 42)
  put(4, 8)
  put(2, 2)
  entry(0x8769, 4, 1, 38)
  entry(0x8825, 4, 1, 56)
  put(4, 0)
  put(2, 1)
  entry(0x9003, 2, 20, 110)
  put(4, 0)
  put(2, 4)
  entry(1, 2, 2, 0x4e000000)
  entry(2, 5, 3, 130)
  entry(3, 2, 2, 0x57000000)
  entry(4, 5, 3, 154)
  put(4, 0)
  for (const c of '2026:03:04 08:15:02\0') tiff.setUint8(o++, c.charCodeAt(0))
  put(4, 53, 1, 24, 1, 0, 1, 2, 1, 59, 1, 24, 1)
  const head = [0xff, 0xd8, 0xff, 0xe1, 0, 2 + 6 + 178, ...'Exif\0\0'].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c))
  const out = new Uint8Array(head.length + 178)
  out.set(head)
  out.set(new Uint8Array(tiff.buffer), head.length)
  return out.buffer
}

test('readExif finds the time and GPS position', () => {
  const exif = readExif(jpegWithExif())
  expect(exif.takenAt).toEqual(new Date(2026, 2, 4, 8, 15, 2))
  expect(exif.lat).toBeCloseTo(53.4)
  expect(exif.lon).toBeCloseTo(-2.99)
})

test('photoInfo says when the time is only the file date', async () => {
  const named = await photoInfo(new File(['x'], '2026-03-04_08-15-02.jpg', { lastModified: 0 }))
  expect(named).toMatchObject({ takenAt: new Date(2026, 2, 4, 8, 15, 2), guessed: false })
  const plain = await photoInfo(new File(['x'], 'IMG-WA0001.jpg', { lastModified: 1_700_000_000_000 }))
  expect(plain).toMatchObject({ takenAt: new Date(1_700_000_000_000), guessed: true })
})

test('readExif ignores non-JPEG data', () => {
  expect(readExif(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer)).toEqual({})
})
