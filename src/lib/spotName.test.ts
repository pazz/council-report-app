import { expect, test } from 'vitest'
import { spotName } from './spotName'

test('the postcode is split off a name that still ends with it', () => {
  expect(spotName({ name: 'Smithdown Road, L15 3JL', postcode: 'L15 3JL' })).toEqual({ title: 'Smithdown Road', postcode: 'L15 3JL' })
  expect(spotName({ name: 'By the school', postcode: 'L15 3JL' })).toEqual({ title: 'By the school', postcode: '' })
  expect(spotName({ name: 'New spot', postcode: '' })).toEqual({ title: 'New spot', postcode: '' })
})
