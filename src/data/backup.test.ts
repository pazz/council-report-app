import { expect, test } from 'vitest'
import { parseBackup, serialiseBackup } from './backup'
import type { Sighting, Spot } from '../types'

const spot = { id: 'p', name: 'X', lat: 53.4, lon: -2.9, radius: 50 } as Spot
const sighting = (photo: Blob) =>
  ({ id: 's', photo, takenAt: '2026-03-02T08:10:00.000Z', lat: 53.4, lon: -2.9, spotId: 'p', reportedAt: ['2026-03-05'] }) as Sighting

test('backup round trip keeps photos', async () => {
  const json = await serialiseBackup({ spots: [spot], sightings: [sighting(new Blob(['jpeg bytes'], { type: 'image/jpeg' }))] })
  const back = await parseBackup(json)
  expect(back.spots).toEqual([spot])
  expect(back.sightings[0].reportedAt).toEqual(['2026-03-05'])
  expect(await back.sightings[0].photo.text()).toBe('jpeg bytes')
})

test('parseBackup rejects foreign or damaged files', async () => {
  await expect(parseBackup('{}')).rejects.toThrow('not a backup')
  const json = JSON.parse(await serialiseBackup({ spots: [], sightings: [sighting(new Blob(['x'], { type: 'image/jpeg' }))] }))
  await expect(parseBackup(JSON.stringify(json))).rejects.toThrow('Sighting 1')
})
