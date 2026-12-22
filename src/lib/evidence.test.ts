import { expect, test } from 'vitest'
import type { Sighting } from '../types'
import { evidence } from './evidence'

const at = (id: string, day: number, hour: number, minute: number, reg?: string, reportedAt: string[] = []): Sighting => ({
  id,
  photo: new Blob(),
  takenAt: new Date(2026, 11, day, hour, minute).toISOString(),
  reg,
  reportedAt,
  createdAt: '',
})

test('plates seen again, however they were typed, and the busiest hour', () => {
  const e = evidence([at('a', 15, 8, 14, 'dk19  vrt'), at('b', 17, 16, 5, 'DK19 VRT '), at('c', 21, 8, 22, 'LV15 GJD'), at('d', 22, 8, 50)])
  expect(e.repeats).toEqual([['DK19 VRT', 2]])
  expect(e.busiest).toEqual({ hour: 8, count: 3 })
})

test('too few photos name no busiest hour', () => {
  expect(evidence([]).busiest).toBeUndefined()
  expect(evidence([at('a', 15, 8, 1), at('b', 16, 8, 2)]).busiest).toBeUndefined()
  expect(evidence([at('a', 15, 8, 1), at('b', 16, 10, 2), at('c', 16, 12, 2)]).busiest).toBeUndefined()
})

test('dots that would overlap are stacked, and times off the line sit at its ends', () => {
  const e = evidence([at('a', 15, 8, 0), at('b', 16, 8, 5, undefined, ['2026-12-17']), at('c', 16, 14, 0), at('d', 16, 23, 0)])
  expect(e.dots.map((d) => [d.id, d.level, d.reported])).toEqual([
    ['a', 0, false],
    ['b', 1, true],
    ['c', 0, false],
    ['d', 0, false],
  ])
  expect(e.dots[3].at).toBe(100)
  expect(e.levels).toBe(2)
})
