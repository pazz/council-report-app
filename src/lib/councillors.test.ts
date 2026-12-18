import { expect, test } from 'vitest'
import { councillorsFor } from './councillors'

test('ward names match however postcodes.io spells them', () => {
  expect(councillorsFor('Kensington and Fairfield').length).toBeGreaterThan(0)
  expect(councillorsFor('Kensington & Fairfield')).toEqual(councillorsFor('kensington and fairfield'))
  expect(councillorsFor('Nowhere')).toEqual([])
})
