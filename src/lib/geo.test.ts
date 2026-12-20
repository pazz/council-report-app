import { expect, test } from 'vitest'
import { distance, nearestSpot, tidyPostcode } from './geo'
import type { Spot } from '../types'

const spot = (id: string, lat: number, lon: number, radius = 50) => ({ id, lat, lon, radius }) as Spot

test('distance is about right for 100 m north', () => {
  expect(distance(53.4, -2.9, 53.4009, -2.9)).toBeCloseTo(100, -1)
})

test('nearestSpot picks the closest spot that covers the point', () => {
  const spots = [spot('a', 53.4, -2.9), spot('b', 53.4003, -2.9), spot('c', 53.5, -2.9, 100_000)]
  expect(nearestSpot(53.40025, -2.9, spots)?.id).toBe('b')
  expect(nearestSpot(53.45, -2.9, spots)?.id).toBe('c')
  expect(nearestSpot(53.4, -2.9, [spot('far', 53.41, -2.9)])).toBeUndefined()
})

test('later photos do not join a one-off report', () => {
  const at = { lat: 53.4, lon: -2.9, radius: 50 }
  expect(nearestSpot(53.4, -2.9, [{ ...at, id: 'x', kind: 'one-parking' } as Spot])).toBeUndefined()
  expect(nearestSpot(53.4, -2.9, [{ ...at, id: 'y', kind: 'damage' } as Spot])?.id).toBe('y')
})

test('postcodes get their space', () => {
  expect(['l170ba', 'L17 0BA', ' L17  0ba ', 'L1 8JQ', 'CH415DF'].map(tidyPostcode)).toEqual([
    'L17 0BA',
    'L17 0BA',
    'L17 0BA',
    'L1 8JQ',
    'CH41 5DF',
  ])
  expect(tidyPostcode('nonsense')).toBe('NONSENSE')
})
