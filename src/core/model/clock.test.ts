import { expect, test } from 'bun:test'
import { formatPace100, formatTime } from './units.ts'

const plain = (s: string) => s.replaceAll('\u00a0', ' ')

test('a time is rounded before it is split: never sixty seconds', () => {
  expect(formatTime(119.6, false)).toBe('2:00')
  expect(formatTime(3599.7, false)).toBe('1:00:00')
  expect(formatTime(119.96)).toBe('2:00')
  expect(formatTime(119.94)).toBe('1:59.9')
  expect(plain(formatPace100(89.6, 'm'))).toBe('1:30 /100 m')
})
