import { describe, expect, test } from 'bun:test'
import type { Exercise } from '../model/schemas.ts'
import { nameExercises } from './names.ts'

const e = (id: string, name: string): Exercise => ({ id, name, metric: 'weight_reps' })
const named = (language: 'en' | 'fr' | 'de', ...all: Exercise[]) => nameExercises(all, language).map((x) => x.name)

describe('names of the exercises that come with the app', () => {
  test("a demo or preset exercise reads in the athlete's language for exercises, whatever it was added in", () => {
    const french = [e('bench-press', 'Développé couché'), e('preset-lat-pulldown', 'Tirage vertical')]
    expect(named('en', ...french)).toEqual(['Bench press', 'Lat pulldown'])
    expect(named('fr', e('bench-press', 'Bench press'))).toEqual(['Développé couché'])
  })

  test('a name the athlete chose is left alone', () => {
    expect(named('en', e('bench-press', 'Mon développé'), e('preset-lat-pulldown', 'Ma poulie'))).toEqual([
      'Mon développé',
      'Ma poulie',
    ])
  })

  test('an exercise the athlete made keeps its name, even one a preset has in another language', () => {
    expect(named('en', e('01M7ZQ', 'Développé couché'))).toEqual(['Développé couché'])
  })

  test('nothing else changes, and what already has the right name is returned as it is', () => {
    const own = { ...e('preset-lat-pulldown', 'Tirage vertical'), notes: 'seat 4', updatedAt: '2026-12-01T00:00:00Z' }
    const right = e('bench-press', 'Bench press')
    const all = nameExercises([own, right], 'en')
    expect(all[0]).toEqual({ ...own, name: 'Lat pulldown' })
    expect(all[1]).toBe(right)
    expect(own.name).toBe('Tirage vertical')
  })
})
