import { describe, expect, test } from 'bun:test'
import { Goal, Session } from '../model/schemas.ts'
import { PRESET_EXERCISES, PRESET_SPORTS } from '../presets/catalog.ts'
import { buildPreset, programsOf } from '../presets/presets.ts'
import { ATHLETE, program } from '../testkit.test.ts'
import { DEMO_EXERCISES, PRESET_TWINS } from './catalog.ts'
import { buildDemo, type DemoData, demoRemoval, demoSports } from './demo.ts'

const today = '2026-10-16'
const now = new Date('2026-10-16T08:00:00Z')
const empty = { exercises: [], disciplines: [] }
const demo = (over: Partial<Parameters<typeof buildDemo>[0]> = {}) =>
  buildDemo({ sports: PRESET_SPORTS, today, library: empty, exerciseLanguage: 'en', now, ...over })
/** As the app writes them: everything of one load has its date. */
const at = (updatedAt: string, d: Partial<DemoData>): Partial<DemoData> =>
  Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => ({ ...x, updatedAt })) : v]))
const both = (a: Partial<DemoData>, b: Partial<DemoData>): DemoData => {
  const of = <K extends keyof DemoData>(k: K) => [...(a[k] ?? []), ...(b[k] ?? [])] as DemoData[K]
  return {
    disciplines: of('disciplines'),
    exercises: of('exercises'),
    programs: of('programs'),
    sessions: of('sessions'),
    goals: of('goals'),
  }
}

describe('demo', () => {
  test('is example sessions and goals, no program, with only the exercises they need', () => {
    const d = demo()
    expect(d.programs).toEqual([])
    expect(d.sessions).toHaveLength(25)
    expect(d.goals.map((g) => g.id)).toEqual(['demo-goal-gym', 'demo-goal-swim', 'demo-goal-track'])
    for (const s of d.sessions) {
      expect(Session.safeParse(s).success).toBe(true)
      expect(s.id).toStartWith('demo-session-')
      expect(s.date < today && s.status === 'done').toBe(true)
    }
    for (const g of d.goals) expect(Goal.safeParse(g).success).toBe(true)
    const used = new Set(d.sessions.flatMap((s) => s.entries.map((e) => e.exerciseId)))
    expect(new Set(d.exercises.map((e) => e.id))).toEqual(used)
    expect(d.disciplines.map((x) => x.id)).toEqual(['preset-gym', 'preset-swim', 'preset-running'])
    // Same input, same demo.
    expect(demo().sessions).toEqual(d.sessions)
  })

  test('one sport brings its own only, and is known as loaded', () => {
    const d = demo({ sports: ['running'] })
    expect(d.disciplines.map((x) => x.id)).toEqual(['preset-running'])
    expect(d.sessions).toHaveLength(5)
    expect(demoSports(d)).toEqual(['running'])
  })

  test('its sessions are under a sport that exists, the one of the exercises used', () => {
    const track = ATHLETE.disciplines.find((d) => d.id === 'demo-track')
    const mine = { id: 'mine', name: 'Sprints', color: track?.color } as (typeof ATHLETE.disciplines)[number]
    const exercises = ATHLETE.exercises.map((e) =>
      e.disciplineId === 'demo-track' ? { ...e, disciplineId: 'mine' } : e,
    )
    const d = demo({ sports: ['running'], library: { exercises, disciplines: [mine] } })
    expect(d.disciplines).toEqual([])
    expect(new Set(d.sessions.map((s) => s.disciplineId))).toEqual(new Set(['mine']))
    // That sport deleted: none, rather than one that is not there.
    const orphan = demo({ sports: ['running'], library: { exercises, disciplines: [] } })
    expect(new Set(orphan.sessions.map((s) => s.disciplineId))).toEqual(new Set([undefined]))
  })

  test("is written on the athlete's own exercises when they have them", () => {
    const d = demo({ library: ATHLETE })
    expect(d.exercises).toEqual([])
    const ids = new Set(ATHLETE.exercises.map((e) => e.id))
    for (const s of d.sessions) for (const e of s.entries) expect(ids.has(e.exerciseId)).toBe(true)
  })

  test('removed from an empty app, it leaves nothing', () => {
    const d = both(at('t1', demo()), {})
    const gone = demoRemoval(d)
    for (const k of ['disciplines', 'exercises', 'programs', 'sessions', 'goals'] as const)
      expect(gone[k]).toHaveLength(d[k].length)
  })

  test('removed, it leaves presets added before or after it whole', () => {
    const preset = (library: typeof ATHLETE | typeof empty) =>
      buildPreset({ sports: ['gym'], programs: programsOf(['gym']), library, exerciseLanguage: 'en' })
    const before = preset(empty)
    const first = both(at('t0', before), at('t1', demo({ sports: ['gym'], library: before })))
    const loaded = demo({ sports: ['gym'] })
    const second = both(at('t1', loaded), at('t2', preset(loaded)))
    for (const all of [first, second]) {
      expect(all.exercises.filter((e) => e.id === 'preset-back-squat')).toHaveLength(1)
      const gone = demoRemoval(all)
      expect(gone.exercises).toEqual([])
      expect(gone.disciplines).toEqual([])
      expect(gone.programs).toEqual([])
      expect(gone.sessions).toHaveLength(10)
      expect(gone.goals).toHaveLength(1)
    }
  })

  test('removed, it leaves nothing of a sport of which nothing else was added', () => {
    const gym = buildPreset({ sports: ['gym'], library: empty, exerciseLanguage: 'en' })
    const gone = demoRemoval(both(at('t0', gym), at('t1', demo({ library: gym }))))
    expect(gone.exercises.sort()).toEqual([
      'preset-run-100',
      'preset-run-60',
      'preset-swim-freestyle',
      'preset-swim-kick',
    ])
    expect(gone.disciplines).toEqual(['preset-swim', 'preset-running'])
  })

  test('removed, it leaves an exercise added on its own or changed since, with its sport', () => {
    const one = buildPreset({ only: ['back-squat'], library: empty, exerciseLanguage: 'en' })
    const swim = demo({ sports: ['swim'] })
    const gone = demoRemoval(both(at('t0', one), at('t1', swim)))
    expect(gone.exercises.sort()).toEqual(['preset-swim-freestyle', 'preset-swim-kick'])
    expect(gone.disciplines).toEqual(['preset-swim'])
    // Nothing to remove when no demo is there.
    expect(demoRemoval(both(at('t0', one), {})).exercises).toEqual([])
    const changed = both(at('t1', swim), {})
    changed.exercises = changed.exercises.map((e) => (e.id === 'preset-swim-kick' ? { ...e, updatedAt: 't2' } : e))
    expect(demoRemoval(changed).exercises).toEqual(['preset-swim-freestyle'])
    expect(demoRemoval(changed).disciplines).toEqual([])
  })

  test('removed, the exercises of the first demo go from beside a library, but for those it counts on', () => {
    const track = ATHLETE.exercises.filter((e) => e.disciplineId === 'demo-track')
    const disciplines = ATHLETE.disciplines.filter((d) => d.id === 'demo-track')
    const library = (own: typeof track) =>
      buildPreset({ sports: ['running'], library: { exercises: own, disciplines: [] }, exerciseLanguage: 'en' })
    // The library came first: it has all of its own.
    const after = demoRemoval(both(at('t0', library([])), { exercises: track, disciplines }))
    expect(after.exercises.sort()).toEqual(track.map((e) => e.id).sort())
    expect(after.disciplines).toEqual(['demo-track'])
    // The library came second and was built on them: only those with no twin in it go (jumps are in the one of the gym).
    const before = demoRemoval(both(at('t0', library(track)), { exercises: track, disciplines }))
    expect(before.exercises.sort()).toEqual(['block-start', 'box-jump', 'broad-jump', 'depth-jump', 'sprint-30'])
    expect(before.disciplines).toEqual([])
  })

  test('removed, it leaves a program of the first demo changed since', () => {
    const old = { ...program('five-three-one'), id: 'demo-program-five-three-one', updatedAt: '2026-12-01T00:00:00Z' }
    expect(demoRemoval(both({ programs: [old] }, {})).programs).toEqual([])
  })

  test("removed, it keeps what the athlete's own sessions use, and the program of an older demo they trained on", () => {
    const mine = {
      id: 'mine',
      date: today,
      title: 'Mine',
      programRef: { programId: 'demo-program-beginner-full-body', week: 0, day: 0 },
      entries: [{ id: 'x', exerciseId: 'preset-run-60', sets: [{ done: true, time: 8 }] }],
      status: 'done' as const,
    }
    const old = (['beginner-full-body', 'swim-1500'] as const).map((id) => ({
      ...program(id),
      id: `demo-program-${id}`,
    }))
    const gone = demoRemoval(both(at('t1', demo()), { sessions: [mine], programs: old, exercises: ATHLETE.exercises }))
    expect(gone.sessions).not.toContain('mine')
    expect(gone.programs).toEqual(['demo-program-swim-1500'])
    expect(gone.exercises).not.toContain('preset-run-60')
    expect(gone.exercises).not.toContain('back-squat')
    expect(gone.exercises).toContain('leg-curl')
    expect(gone.disciplines).not.toContain('preset-running')
  })
})

describe('the exercises of the first demo', () => {
  test('are completed by the presets without a second copy, whatever they are called', () => {
    const exercises = ATHLETE.exercises.map((e) => ({ ...e, name: `Autre nom ${e.id}` }))
    const added = buildPreset({
      sports: PRESET_SPORTS,
      library: { exercises, disciplines: ATHLETE.disciplines },
      exerciseLanguage: 'en',
    })
    const ids = new Set(added.exercises.map((e) => e.id))
    for (const slug of Object.values(PRESET_TWINS)) expect(ids.has(`preset-${slug}`)).toBe(false)
  })

  test('are measured as their twins in the presets are', () => {
    for (const [id, slug] of Object.entries(PRESET_TWINS)) {
      const demo = DEMO_EXERCISES.find((e) => e.id === id)
      const preset = PRESET_EXERCISES.find((e) => e.slug === slug)
      expect(preset).toBeDefined()
      expect([id, demo?.metric, demo?.distance]).toEqual([id, preset?.metric as never, preset?.distance as never])
    }
  })
})
