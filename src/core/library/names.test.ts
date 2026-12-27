import { describe, expect, test } from 'bun:test'
import { messagesFor } from '../i18n/index.ts'
import type { Exercise, ExerciseLanguage, Program, Session } from '../model/schemas.ts'
import { buildPreset, type PresetId } from '../presets/presets.ts'
import { customizeProgram } from '../presets/refresh.ts'
import { findDiscipline, nameDisciplines, nameExercises, namePrograms, nameSessions } from './names.ts'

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

const program = (id: PresetId, exerciseLanguage: ExerciseLanguage): Program => {
  const [p] = buildPreset({ programs: [id], library: { exercises: [], disciplines: [] }, exerciseLanguage }).programs
  if (!p) throw new Error(id)
  return p
}
const days = (p: Program | undefined) => p?.weeks[0]?.days.map((d) => d.name)

describe('names of the sessions, programs and disciplines that come with the app', () => {
  test('a preset added in French reads in English, its sessions too', () => {
    const [ppl, beginner] = namePrograms([program('gym-machines-ppl', 'fr'), program('beginner-full-body', 'fr')], 'en')
    expect(days(program('gym-machines-ppl', 'fr'))).toEqual(['Poussée', 'Tirage', 'Jambes'])
    expect(days(ppl)).toEqual(['Push', 'Pull', 'Legs'])
    expect(beginner?.name).toBe('Beginner full body')
    expect(days(namePrograms([program('gym-machines-ppl', 'en')], 'fr')[0])).toEqual(['Poussée', 'Tirage', 'Jambes'])
  })

  test('a copy made of it follows, one the athlete renamed or wrote does not', () => {
    const copy = customizeProgram(program('gym-machines-ppl', 'fr'), 'mine', 'Mon PPL')
    const [shown] = namePrograms([copy], 'en')
    expect(shown?.name).toBe('Mon PPL')
    expect(days(shown)).toEqual(['Push', 'Pull', 'Legs'])
    const renamed = structuredClone(copy)
    const [first] = renamed.weeks[0]?.days ?? []
    if (first) first.name = 'Pecs'
    expect(namePrograms([renamed], 'en')[0]).toBe(renamed)
  })

  test('a program written by hand under the same session names is not taken for a copy', () => {
    const own = customizeProgram(program('gym-machines-ppl', 'fr'), 'mine', 'Mon PPL')
    own.weeks = own.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) => ({ ...d, blocks: [{ id: d.id, exerciseId: 'my-own', sets: 3, reps: 8 }] })),
    }))
    expect(namePrograms([own], 'en')[0]).toBe(own)
  })

  test("the demo's sessions follow, unless retitled", () => {
    const demo = (id: string, title: string): Session => ({
      id,
      title,
      date: '2026-12-20',
      entries: [],
      status: 'done',
    })
    const all = [
      demo('demo-session-track-1', messagesFor('fr').presets.plans.days.maxVelocity),
      demo('demo-session-swim-1', 'Avec le club'),
    ]
    expect(nameSessions(all, [], 'en').map((s) => s.title)).toEqual([
      messagesFor('en').presets.plans.days.maxVelocity,
      'Avec le club',
    ])
  })

  test('the sessions logged from them keep their week, and one typed by hand its title', () => {
    const session = (title: string, programId?: string): Session => ({
      id: title,
      date: '2026-12-20',
      title,
      entries: [],
      status: 'done',
      ...(programId ? { programRef: { programId, week: 0, day: 0 } } : {}),
    })
    const copy = customizeProgram(program('gym-machines-ppl', 'fr'), 'mine', 'Mon PPL')
    const all = [
      session('Poussée', 'preset-program-gym-machines-ppl'),
      session('Jambes', 'mine'),
      session('Développé couché · Semaine 3 · 5/3/1', 'preset-program-five-three-one'),
      session('Poussée du dimanche', 'preset-program-gym-machines-ppl'),
      session('Poussée · avec Léa', 'preset-program-gym-machines-ppl'),
      session('Poussée', 'another'),
      session('Poussée'),
    ]
    expect(nameSessions(all, [copy], 'en').map((s) => s.title)).toEqual([
      'Push',
      'Legs',
      'Bench · Semaine 3 · 5/3/1',
      'Poussée du dimanche',
      'Poussée · avec Léa',
      'Poussée',
      'Poussée',
    ])
  })

  test('a discipline of the presets or the demo follows, one the athlete renamed does not', () => {
    const all = [
      { id: 'preset-gym', name: 'Musculation', color: 'blue' as const },
      { id: 'demo-swim', name: 'Natation', color: 'aqua' as const },
      { id: 'preset-running', name: 'Piste', color: 'red' as const },
      { id: 'mine', name: 'Musculation', color: 'red' as const },
    ]
    expect(nameDisciplines(all, 'en').map((d) => d.name)).toEqual(['Gym', 'Swimming', 'Piste', 'Musculation'])
  })

  test('a discipline is found by its name in any language, its own name first', () => {
    const all = [
      { id: 'preset-gym', name: 'Musculation', color: 'blue' as const },
      { id: 'preset-running', name: 'Piste', color: 'red' as const },
      { id: 'mine', name: 'Running', color: 'red' as const },
    ]
    expect(findDiscipline(all, 'gym')?.id).toBe('preset-gym')
    expect(findDiscipline(all, 'Running')?.id).toBe('mine')
    expect(findDiscipline(all, 'Course à pied')).toBeUndefined()
    expect(findDiscipline(all, 'mine')?.id).toBe('mine')
  })

  test('each name of a preset stands for one session, in every language', () => {
    for (const from of ['en', 'fr', 'de'] as const)
      for (const id of ['five-three-one', 'sprinter-100', 'swim-1500', 'swim-endurance', 'running-10k'] as const)
        for (const to of ['en', 'fr', 'de'] as const)
          expect(namePrograms([program(id, from)], to)[0]?.weeks.map((w) => w.days.map((d) => d.name))).toEqual(
            program(id, to).weeks.map((w) => w.days.map((d) => d.name)),
          )
  })
})
