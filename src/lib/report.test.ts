import { expect, test } from 'vitest'
import { draft, photoName, signature } from './report'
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

test('letters are signed with the postcode, saying so when it is in the ward', () => {
  expect(signature('A Cyclist', 'L17 8XY', true)).toBe('A Cyclist\nL17 8XY, in your ward')
  expect(signature('A Cyclist', 'L17 8XY', false)).toBe('A Cyclist\nL17 8XY')
  expect(signature('A Cyclist', '', false)).toBe('A Cyclist')
  expect(signature('', '', true)).toBe('[your name]')
})

test('each kind of spot has its own wording', () => {
  const one = [s('1', '2026-03-02T08:10:00', 'ab12 cde')]
  const d = (kind: Spot['kind'], b = one) => draft({ ...spot, kind }, b, b, 'A Cyclist', ['Councillor Jane Smith'])
  expect(d('one-parking').what).toBe(
    'On Monday 2 March 2026 at 08:10, a vehicle (AB12 CDE) was parked in the marked cycle lane on Smithdown Road (L15 3JL), forcing cyclists out into the traffic. The attached photograph shows it; my camera records the time on the image.',
  )
  expect(d('one-driving').what).toContain('the driver of a vehicle (AB12 CDE) [was driving far too fast')
  expect(d('speeding', batch).what).toContain('Vehicles regularly drive too fast on Smithdown Road (L15 3JL)')
  expect(d('speeding', batch).letter).toContain('speed checks')
  expect(d('damage').subject).toBe('Damaged cycle lane on Smithdown Road')
  expect(d('layout').letter).toContain('I am writing about a part of the road in your ward that is unsafe to cycle.')
  expect(d('layout').what).toContain('[the bus stop is in the cycle lane')
  expect(draft(spot, one, one, 'X', []).subject).toBe('Repeated parking in the cycle lane on Smithdown Road') // no kind: cycle lane parking
})
