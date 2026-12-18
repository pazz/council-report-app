import { expect, test } from 'vitest'
import { draft, photoName } from './report'
import type { Sighting, Spot } from '../types'

const spot = { id: 'p', name: 'Smithdown', street: 'Smithdown Road', postcode: 'L15 3JL' } as Spot
const s = (id: string, takenAt: string, reg?: string) =>
  ({ id, takenAt, reg, reportedAt: [], street: 'Smithdown Road' }) as unknown as Sighting

const batch = [s('1', '2026-03-02T08:10:00', 'ab12 cde'), s('2', '2026-03-03T17:45:00', 'AB12  CDE'), s('3', '2026-03-03T08:30:00')]

test('draft counts vehicles, days and repeat plates', () => {
  const d = draft(spot, batch, batch, 'A Cyclist', ['Councillor Jane Smith', 'Councillor Bob Jones'])
  expect(d.what).toContain('on Smithdown Road (L15 3JL)')
  expect(d.what).toContain('3 vehicles parked there on 2 different days')
  expect(d.what).toContain('AB12 CDE (2 times)')
  expect(draft(spot, [batch[0]], [batch[0]], 'X', []).what).toContain('On 2 March 2026 I photographed 1 vehicle parked there.')
  expect(d.what).not.toContain('In total')
  expect(d.what).toContain('- Monday 2 March 2026, 08:10, AB12 CDE')
  expect(d.when).toBe('Seen on Monday (1), Tuesday (2), between 08:10 and 17:45.')
  expect(d.letter).toMatch(/^Dear Councillors Smith and Jones,/)
  expect(d.letter).toMatch(/A Cyclist$/)
})

test('draft mentions the running total when earlier sightings exist', () => {
  const all = [s('0', '2026-01-05T09:00:00'), ...batch]
  expect(draft(spot, batch, all, 'X', []).what).toContain('In total I have recorded 4 such cases here since 5 January 2026.')
})

test('photoName is sortable and names the street', () => {
  expect(photoName(batch[0], 0)).toBe('2026-03-02_08-10_smithdown-road_1.jpg')
})
