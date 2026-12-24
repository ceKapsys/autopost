import { expect, it } from 'vitest'
import { formatInZone } from './time'

it('shows UTC times in the brand timezone', () => {
  expect(formatInZone('2026-12-24T14:10:00Z', 'Asia/Dhaka')).toBe('Thu 24 Dec, 8:10 pm')
  expect(formatInZone('2026-12-24T18:05:00Z', 'Asia/Dhaka')).toBe('Fri 25 Dec, 12:05 am')
})
