import { expect, test } from 'vitest'
import { dayLabel, whenLabel } from './when'

const now = new Date(2026, 11, 22, 0, 30)

test('recent days by name, others by date', () => {
  expect(whenLabel(new Date(2026, 11, 22, 0, 5), now)).toBe('Today 00:05')
  expect(dayLabel(new Date(2026, 11, 21, 23, 59), now)).toBe('Yesterday')
  expect(dayLabel(new Date(2026, 11, 20, 23, 59), now)).toBe('20 Dec')
  expect(dayLabel(new Date(2025, 11, 22), now)).toBe('22 Dec 2025')
})

test('across the change of clocks', () => {
  expect(dayLabel(new Date(2026, 2, 28, 12), new Date(2026, 2, 29, 12))).toBe('Yesterday')
})
