import { expect, it } from 'vitest'
import { addDays, formatInZone, toLocal, toUtc, weekday } from './time'

it('shows UTC times in the brand timezone', () => {
  expect(formatInZone('2026-12-24T14:10:00Z', 'Asia/Dhaka')).toBe('Thu 24 Dec, 8:10 pm')
  expect(formatInZone('2026-12-24T18:05:00Z', 'Asia/Dhaka')).toBe('Fri 25 Dec, 12:05 am')
})

it.each([
  ['Asia/Dhaka', '2026-12-24T20:10', '2026-12-24T14:10:00.000Z'],
  ['Asia/Dhaka', '2027-01-01T00:30', '2026-12-31T18:30:00.000Z'],
  ['America/New_York', '2027-03-13T20:10', '2027-03-14T01:10:00.000Z'],
  ['America/New_York', '2027-03-14T20:10', '2027-03-15T00:10:00.000Z'], // clocks changed that morning
])('converts between %s clock time and UTC', (zone, local, utc) => {
  expect(toUtc(local, zone)).toBe(utc)
  expect(toLocal(utc, zone)).toBe(local)
})

it('counts days across month and year ends', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(weekday('2026-12-24')).toBe(4)
})
