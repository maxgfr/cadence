import { afterEach, describe, expect, test } from 'bun:test'
import { messagesFor, setDisplayLocale } from '../i18n/index.ts'
import { namePrograms } from '../library/names.ts'
import { cloneWeek, locate, restartProgram } from '../model/program.ts'
import type { Exercise, Program, Session } from '../model/schemas.ts'
import { buildPreset, programsOf } from './presets.ts'
import { customizeProgram, isPresetProgram, programToChange, refreshPresetPrograms, refreshPresets } from './refresh.ts'

afterEach(() => setDisplayLocale('en'))

const PPL = 'preset-program-gym-machines-ppl'
const added = new Date('2026-01-01T00:00:00Z')
const gym = (library: { exercises: Exercise[]; disciplines: [] } = { exercises: [], disciplines: [] }) =>
  buildPreset({ sports: ['gym'], programs: programsOf(['gym']), library, exerciseLanguage: 'en', now: added })
const must = <T>(x: T | undefined): T => {
  if (x === undefined) throw new Error('missing')
  return x
}
const ppl = () => must(gym().programs.find((p) => p.id === PPL))

function session(
  id: string,
  programRef: Session['programRef'],
  planned?: Program['weeks'][number]['days'][number]['blocks'][number],
): Session {
  return {
    id,
    date: '2026-02-01',
    title: 'Pull',
    ...(programRef ? { programRef } : {}),
    entries: planned ? [{ id: `${id}-e`, exerciseId: planned.exerciseId, sets: [], planned }] : [],
    status: 'done',
  }
}

describe('preset programs follow the code', () => {
  test('a preset program is one added from the presets, not the demo nor one of their own', () => {
    expect(isPresetProgram(ppl())).toBe(true)
    expect(isPresetProgram({ id: 'demo-program-ppl', source: 'template' })).toBe(false)
    expect(isPresetProgram({ id: PPL, source: 'manual' })).toBe(false)
  })

  test('a stored copy the same as the code writes nothing', () => {
    const stored = { ...ppl(), updatedAt: '2026-03-01T00:00:00Z' }
    const fresh = gym().programs
    expect(refreshPresetPrograms({ programs: [stored], sessions: [] }, fresh)).toEqual({ programs: [], sessions: [] })
  })

  test('a stored copy of an older definition takes the code, keeping its dates and resets', () => {
    const current = ppl()
    const old: Program = {
      ...restartProgram(current, new Date('2026-02-01T00:00:00Z')),
      name: 'Old name',
      weeks: current.weeks.map((w) => ({ ...w, days: w.days.map((d) => ({ ...d, blocks: d.blocks.slice(0, 3) })) })),
      createdAt: '2025-12-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
    }
    const { programs, sessions } = refreshPresetPrograms({ programs: [old], sessions: [] }, gym().programs)
    expect(sessions).toEqual([])
    expect(programs).toHaveLength(1)
    const next = must(programs[0])
    expect(next.name).toBe(current.name)
    expect(next.weeks).toEqual(current.weeks)
    expect(next.createdAt).toBe('2025-12-01T00:00:00Z')
    expect(next.resets).toEqual(old.resets)
    // Written once: the refreshed copy is then the same as the code.
    expect(refreshPresetPrograms({ programs: programs, sessions: [] }, gym().programs).programs).toEqual([])
  })

  test('a copy with random ids takes the stable ones by position, once, and its sessions follow', () => {
    const current = ppl()
    const legacy: Program = { ...current, weeks: current.weeks.map(cloneWeek) }
    const pull = must(legacy.weeks[0]?.days[1])
    const hammer = must(pull.blocks[8])
    const logged = session('s1', { programId: PPL, week: 0, day: 1, dayId: pull.id }, hammer)
    const byPosition = session('s2', { programId: PPL, week: 0, day: 2 })
    const elsewhere = session('s3', { programId: 'mine', week: 0, day: 0, dayId: pull.id })
    const gone = session('s4', { programId: PPL, week: 0, day: 0, dayId: 'a-day-deleted-since' })
    const free = session('s5', undefined)
    const stored = { programs: [legacy], sessions: [logged, byPosition, elsewhere, gone, free] }

    const { programs, sessions } = refreshPresetPrograms(stored, gym().programs)
    const next = must(programs[0])
    expect(next.weeks).toEqual(current.weeks)
    expect(sessions.map((s) => s.id)).toEqual(['s1'])
    const moved = must(sessions[0])
    expect(moved.programRef).toEqual({ programId: PPL, week: 0, day: 1, dayId: `${PPL}-w0-d1` })
    expect(moved.entries[0]?.planned?.id).toBe(`${PPL}-w0-d1-b8`)
    expect(moved.entries[0]?.planned?.exerciseId).toBe(hammer.exerciseId)
    expect(locate(next, must(moved.programRef))).toEqual({ week: 0, day: 1 })

    const after = { programs, sessions: stored.sessions.map((s) => sessions.find((x) => x.id === s.id) ?? s) }
    expect(refreshPresetPrograms(after, gym().programs)).toEqual({ programs: [], sessions: [] })
  })

  test('one changed in place, when it could be, becomes a program of their own with its sessions, beside the preset', () => {
    const current = ppl()
    const week = cloneWeek(must(current.weeks[0]))
    const edited: Program = {
      ...current,
      name: 'My split',
      weeks: [{ ...week, days: week.days.slice(1) }],
      updatedAt: '2026-01-20T00:00:00Z',
    }
    const pull = must(edited.weeks[0]?.days[0])
    const logged = session('s1', { programId: PPL, week: 0, day: 0, dayId: pull.id }, must(pull.blocks[0]))
    const { programs, sessions } = refreshPresetPrograms({ programs: [edited], sessions: [logged] }, gym().programs)
    const mine = must(programs.find((p) => p.id === `${PPL}-own`))
    expect(mine.name).toBe('My split')
    expect(mine.weeks).toEqual(edited.weeks)
    expect(isPresetProgram(mine)).toBe(false)
    expect(programs.find((p) => p.id === PPL)?.weeks).toEqual(current.weeks)
    const moved = must(sessions[0])
    expect(moved.programRef).toEqual({ programId: mine.id, week: 0, day: 0, dayId: pull.id })
    expect(locate(mine, must(moved.programRef))).toEqual({ week: 0, day: 0 })
    // Once: the next load changes nothing.
    expect(refreshPresetPrograms({ programs, sessions }, gym().programs)).toEqual({ programs: [], sessions: [] })

    // Under its own name, it is told apart; only restarted, it is still the preset.
    const same = refreshPresetPrograms({ programs: [{ ...edited, name: current.name }], sessions: [] }, gym().programs)
    expect(same.programs.map((p) => p.name)).toEqual([`${current.name} (copy)`, current.name])
    const frenchName = messagesFor('fr').presets.programs['gym-machines-full-body'].name
    const fullBody = must(gym().programs.find((p) => p.templateId === 'gym-machines-full-body'))
    const cut = {
      ...fullBody,
      name: frenchName,
      weeks: fullBody.weeks.map((w) => ({ ...cloneWeek(w), days: cloneWeek(w).days.slice(1) })),
      updatedAt: '2026-01-20T00:00:00Z',
    }
    const inFrench = refreshPresetPrograms({ programs: [cut], sessions: [] }, gym().programs)
    expect(inFrench.programs.map((p) => p.name)).toEqual([`${frenchName} (copy)`, fullBody.name])
    const restarted = {
      ...restartProgram(current, new Date('2026-01-20T00:00:00Z')),
      weeks: current.weeks.map(cloneWeek),
    }
    const after = refreshPresetPrograms(
      { programs: [{ ...restarted, updatedAt: '2026-01-20T00:00:00Z' }], sessions: [] },
      gym().programs,
    )
    expect(after.programs.map((p) => p.id)).toEqual([PPL])
    expect(after.programs[0]?.resets).toEqual(restarted.resets)
  })

  test('a day the code no longer has leaves its sessions as they are', () => {
    const current = ppl()
    const legacy: Program = {
      ...current,
      weeks: current.weeks.map((w) => ({
        ...cloneWeek(w),
        days: [...cloneWeek(w).days, { id: 'extra', name: 'Extra', blocks: [] }],
      })),
    }
    const logged = session('s1', { programId: PPL, week: 0, day: 3, dayId: 'extra' })
    const { programs, sessions } = refreshPresetPrograms({ programs: [legacy], sessions: [logged] }, gym().programs)
    expect(programs).toHaveLength(1)
    expect(sessions).toEqual([])
  })

  test('a preset program not stored (never added or deleted) is not added, and their own programs are left alone', () => {
    const mine: Program = { ...customizeProgram(ppl(), 'mine', 'Mine', added), name: 'Mine' }
    const demo: Program = { ...ppl(), id: 'demo-program-ppl', name: 'Demo' }
    expect(refreshPresetPrograms({ programs: [mine, demo], sessions: [] }, gym().programs)).toEqual({
      programs: [],
      sessions: [],
    })
  })

  test('names in another language alone are not written: each device shows its own', () => {
    const french = namePrograms(gym().programs, 'fr').filter((p) => p.id === PPL)
    expect(french[0]?.weeks[0]?.days[0]?.name).toBe('Poussée')
    expect(refreshPresetPrograms({ programs: french, sessions: [] }, gym().programs).programs).toEqual([])
  })

  test('goals and notes follow the interface language, every name its own setting', () => {
    const stored = ppl()
    setDisplayLocale('fr')
    const { programs, exercises } = refreshPresets(
      { programs: [stored], sessions: [], exercises: gym().exercises, disciplines: gym().disciplines },
      'en',
    )
    expect(programs).toHaveLength(1)
    expect(programs[0]?.goal).not.toBe(stored.goal)
    expect(programs[0]?.name).toBe(stored.name)
    expect(programs[0]?.weeks[0]?.days.map((d) => d.name)).toEqual(['Push', 'Pull', 'Legs'])
    expect(exercises).toEqual([])
  })
})

describe('refreshing from the library', () => {
  test('adds only the exercises the preset programs use and the library lacks, then nothing', () => {
    const full = gym()
    const stored = {
      programs: [must(full.programs.find((p) => p.id === PPL))],
      sessions: [],
      // The hammer curl was deleted, the barbell bench press (in no program) too.
      exercises: full.exercises.filter((e) => e.id !== 'preset-hammer-curl' && e.id !== 'preset-barbell-bench-press'),
      disciplines: full.disciplines,
    }
    const first = refreshPresets(stored, 'en')
    expect(first.programs).toEqual([])
    expect(first.disciplines).toEqual([])
    expect(first.exercises.map((e) => e.id)).toEqual(['preset-hammer-curl'])
    const again = refreshPresets({ ...stored, exercises: [...stored.exercises, ...first.exercises] }, 'en')
    expect(again).toEqual({ programs: [], sessions: [], exercises: [], disciplines: [] })
  })

  test('an exercise of their own the program was built on is still used', () => {
    const mine: Exercise = { id: 'mine', name: 'Hammer curl', metric: 'weight_reps' }
    const built = gym({ exercises: [mine], disciplines: [] })
    const program = must(built.programs.find((p) => p.id === PPL))
    const stored = {
      programs: [program],
      sessions: [],
      exercises: [mine, ...built.exercises],
      disciplines: built.disciplines,
    }
    expect(refreshPresets(stored, 'en')).toEqual({ programs: [], sessions: [], exercises: [], disciplines: [] })
  })

  test('with no preset program stored there is nothing to do', () => {
    expect(refreshPresets({ programs: [], sessions: [], exercises: [], disciplines: [] }, 'en')).toEqual({
      programs: [],
      sessions: [],
      exercises: [],
      disciplines: [],
    })
  })
})

describe('customizing', () => {
  test('a copy of their own with fresh ids, no longer a preset, its progress from nothing', () => {
    const preset = restartProgram(ppl())
    const now = new Date('2026-05-01T00:00:00Z')
    const copy = customizeProgram(preset, 'copy-1', 'Push Pull Legs (copy)', now)
    expect(copy.id).toBe('copy-1')
    expect(copy.name).toBe('Push Pull Legs (copy)')
    expect(copy.source).toBe('manual')
    expect(copy.templateId).toBeUndefined()
    expect(copy.resets).toBeUndefined()
    expect(copy.createdAt).toBe(now.toISOString())
    expect(isPresetProgram(copy)).toBe(false)
    expect(copy.weeks[0]?.days.map((d) => d.name)).toEqual(preset.weeks[0]?.days.map((d) => d.name))
    expect(copy.weeks[0]?.days[0]?.blocks.map((b) => b.exerciseId)).toEqual(
      preset.weeks[0]?.days[0]?.blocks.map((b) => b.exerciseId),
    )
    expect(copy.weeks[0]?.days[0]?.id).not.toBe(preset.weeks[0]?.days[0]?.id)
    expect(customizeProgram(preset, 'x', 'n'.repeat(120), now).name).toHaveLength(80)
  })
})

describe('a change proposed to a program', () => {
  test('is made on a copy of a preset program, on their own program as it is', () => {
    const preset = ppl()
    const changed = { ...preset, weeks: preset.weeks.map((w) => ({ ...w, days: w.days.slice(0, 2) })) }
    const onPreset = programToChange(changed, 'copy-1', 'Push Pull Legs (copy)')
    expect(onPreset.customized).toBe(true)
    expect(onPreset.program.id).toBe('copy-1')
    expect(isPresetProgram(onPreset.program)).toBe(false)
    expect(onPreset.program.weeks[0]?.days).toHaveLength(2)
    const mine = customizeProgram(preset, 'mine', 'Mine')
    expect(programToChange(mine, 'copy-2', 'Mine (copy)')).toEqual({ program: mine, customized: false })
  })
})
