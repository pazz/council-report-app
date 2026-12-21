import { expect, test } from 'vitest'
import { parseBackup, serialiseBackup } from './backup'
import type { Sighting, Spot } from '../types'

const spot = { id: 'p', name: 'X', lat: 53.4, lon: -2.9, radius: 50 } as Spot
const sighting = (id: string, photo: Blob) =>
  ({ id, photo, takenAt: '2026-03-02T08:10:00.000Z', lat: 53.4, lon: -2.9, spotId: 'p', reportedAt: ['2026-03-05'] }) as Sighting
const jpeg = (text: string) => new Blob([text], { type: 'image/jpeg' })

test('backup round trip keeps every photo, one record per line', async () => {
  const file = await serialiseBackup({
    spots: [spot],
    sightings: [sighting('a', jpeg('first')), sighting('b', jpeg('second'))],
    reports: [{ id: 'r', spotId: spot.id, kind: 'parking', route: 'letter', sightingIds: ['a'], at: '2026-12-20T10:00:00Z' }],
  })
  expect((await file.text()).trim().split('\n')).toHaveLength(5)
  const back = await parseBackup(file)
  expect(back.spots).toEqual([spot])
  expect(back.reports.map((r) => r.id)).toEqual(['r'])
  expect(back.sightings[1].reportedAt).toEqual(['2026-03-05'])
  expect(await back.sightings[1].photo.text()).toBe('second')
})

test('version 1 backups (one JSON object) still restore', async () => {
  const v1 = {
    format: 'council-report-backup',
    version: 1,
    spots: [spot],
    sightings: [{ ...sighting('a', jpeg('')), photo: 'data:image/jpeg;base64,eA==' }],
  }
  const back = await parseBackup(new Blob([JSON.stringify(v1)]))
  expect(await back.sightings[0].photo.text()).toBe('x')
})

test('parseBackup rejects foreign or damaged files', async () => {
  await expect(parseBackup(new Blob(['{}']))).rejects.toThrow('not a backup')
  await expect(parseBackup(new Blob(['not json']))).rejects.toThrow('not a backup')
  const orphan = await serialiseBackup({ spots: [], sightings: [sighting('a', jpeg('x'))], reports: [] })
  await expect(parseBackup(orphan)).rejects.toThrow('Sighting 1')
})

test("the reporter's details travel with the backup", async () => {
  const details = { name: 'A Rider', email: 'rider@example.org', postcode: 'L15 3JL', homeWard: 'Greenbank Park' }
  const file = await serialiseBackup({ spots: [], sightings: [], reports: [], details })
  expect((await parseBackup(file)).details).toEqual(details)
})
