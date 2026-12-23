import { describe, expect, test } from 'bun:test'
import { entry, set } from '../testkit.test.ts'
import { restoreEntry } from './program.ts'
import { DEFAULT_SETTINGS, readSettings } from './schemas.ts'
import { formatClock, parseTime } from './units.ts'

describe('stored settings', () => {
  test('one this version does not know falls back alone', () => {
    const stored = { ...DEFAULT_SETTINGS, onboarded: true, weightUnit: 'lb', theme: 'sepia' }
    expect(readSettings(stored)).toEqual({ ...DEFAULT_SETTINGS, onboarded: true, weightUnit: 'lb' })
  })

  test('nothing stored, or not settings at all, reads as the defaults', () => {
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(readSettings('damaged')).toEqual(DEFAULT_SETTINGS)
  })
})

describe('undoing one exercise of a session', () => {
  const squat = entry('back-squat', [set({ reps: 5 })])
  const bench = entry('bench-press', [set({ reps: 8 })])
  const row = entry('row', [set({ reps: 10 })])

  test('a removed one goes back to its place, the others stay as they are now', () => {
    const ticked = { ...row, sets: row.sets.map((s) => ({ ...s, done: true, reps: 12 })) }
    expect(restoreEntry([squat, ticked], bench, 1)).toEqual([squat, bench, ticked])
  })

  test('a swapped one takes its place again', () => {
    expect(restoreEntry([squat, { ...bench, exerciseId: 'push-up' }], bench, 1)).toEqual([squat, bench])
  })
})

test('a typed time keeps its hundredths', () => {
  for (const text of ['7.12', '1:05.37', '1:59.96', '12:30', '1:02:05'])
    expect(formatClock(parseTime(text) ?? 0)).toBe(text)
})
