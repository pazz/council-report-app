import { expect, test } from 'vitest'
import { Dc1, parseFileList, parseReply, type Dc1Transport } from './dc1'

// Replies as the DC-1 (firmware V4.0) sent them.
const ok = (cmd: number, extra = '') =>
  `<?xml version="1.0" encoding="UTF-8" ?>\n<Function>\n<Cmd>${cmd}</Cmd>\n<Status>0</Status>\n${extra}</Function>`
const entry = (folder: string, name: string, time: string) =>
  `<ALLFile><File>\n<NAME>${name}</NAME>\n<FPATH>A:\\MotorDV\\${folder}\\${name}</FPATH>\n<SIZE>216695</SIZE>\n<TIMECODE>1546601184</TIMECODE>\n<TIME>${time}</TIME>\n<ATTR>33</ATTR></File>\n</ALLFile>\n`
const list = (...entries: string[]) => `<?xml version="1.0" encoding="UTF-8" ?>\n<LIST>\n${entries.join('')}</LIST>\n`

test('reads command replies', () => {
  expect(parseReply(ok(3012, '<String>DC-1 V4.0</String>\n'))).toEqual({ cmd: 3012, status: 0, string: 'DC-1 V4.0', value: undefined })
  expect(parseReply(ok(3017, '<Value>115867648</Value>\n')).value).toBe('115867648')
  expect(() => parseReply('<html>')).toThrow()
})

test('reads the file list', () => {
  const files = parseFileList(
    list(
      entry('RO', '20251126184632_000005A.MP4', '2025/11/26 18:51:32'),
      entry('Photo', '20261219110552_005617A.JPG', '2026/12/19 11:05:52'),
    ),
  )
  expect(files).toEqual([
    {
      name: '20251126184632_000005A.MP4',
      path: '/MotorDV/RO/20251126184632_000005A.MP4',
      folder: 'RO',
      size: 216695,
      time: '2025/11/26 18:51:32',
      lens: 'A',
    },
    {
      name: '20261219110552_005617A.JPG',
      path: '/MotorDV/Photo/20261219110552_005617A.JPG',
      folder: 'Photo',
      size: 216695,
      time: '2026/12/19 11:05:52',
      lens: 'A',
    },
  ])
})

// A pretend camera: answers commands and gains a photo pair when 2017 is sent.
function fakeCamera() {
  const sent: string[] = []
  const photos = [entry('Photo', '20261219110313_005613A.JPG', ''), entry('Photo', '20261219110313_005614B.JPG', '')]
  const transport: Dc1Transport = {
    async get(path) {
      sent.push(path)
      const cmd = +path.match(/cmd=(\d+)/)![1]
      if (cmd === 3015) return list(entry('Movie', '20261219110030_005611A.MP4', ''), ...photos)
      if (cmd === 2017) photos.push(entry('Photo', '20261219110552_005617A.JPG', ''), entry('Photo', '20261219110553_005618B.JPG', ''))
      return ok(cmd)
    },
    async download(path) {
      sent.push(path)
      return new Blob(['jpeg'], { type: 'image/jpeg' })
    },
  }
  return { sent, camera: new Dc1(transport) }
}

test('sets the clock in local time', async () => {
  const { sent, camera } = fakeCamera()
  await camera.setClock(new Date(2026, 0, 5, 7, 8, 9))
  expect(sent).toEqual(['/?custom=1&cmd=3005&str=2026-01-05', '/?custom=1&cmd=3006&str=07%3A08%3A09'])
})

test('lists one lens of photos only', async () => {
  const { camera } = fakeCamera()
  expect((await camera.photos('A')).map((f) => f.name)).toEqual(['20261219110313_005613A.JPG'])
  expect((await camera.photos('B')).map((f) => f.name)).toEqual(['20261219110313_005614B.JPG'])
})

test('takes a photo and downloads the new one', async () => {
  const { sent, camera } = fakeCamera()
  const { file, photo } = await camera.takePhoto('A')
  expect(file.name).toBe('20261219110552_005617A.JPG')
  expect(photo.type).toBe('image/jpeg')
  expect(sent).toContain('/?custom=1&cmd=2017')
  expect(sent.at(-1)).toBe('/MotorDV/Photo/20261219110552_005617A.JPG')
})

test('a refused command is an error', async () => {
  const camera = new Dc1({ get: async () => ok(2015).replace('<Status>0', '<Status>-13'), download: async () => new Blob() })
  await expect(camera.command(2015, { par: 1 })).rejects.toThrow('status -13')
})
