import { describe, expect, test } from 'bun:test'
import { Program } from '../model/schemas.ts'
import { PRESET_EXERCISES } from '../presets/catalog.ts'
import { buildPreset } from '../presets/presets.ts'
import { DEMO_DISCIPLINES, DEMO_EXERCISES, PRESET_TWINS } from './catalog.ts'
import { buildDemo, demoContents, demoRemoval } from './demo.ts'

const today = '2026-10-16'
const now = new Date('2026-10-16T08:00:00Z')

describe('demo', () => {
  test('one sport brings its discipline, exercises and programs, nothing else', () => {
    const d = buildDemo({ sports: ['swim'], withSessions: false, today, now })
    expect(d.disciplines).toEqual([DEMO_DISCIPLINES.swim])
    expect(d.programs.map((p) => p.name)).toEqual(['1500 m swim build'])
    expect(d.exercises.every((e) => e.disciplineId === 'demo-swim')).toBe(true)
    expect(d.sessions).toEqual([])
    expect(d.goals).toEqual([])
  })

  test("a program's exercises from a sport not chosen come along, in the program's discipline", () => {
    const d = buildDemo({ sports: ['track'], withSessions: false, today, now })
    const squat = d.exercises.find((e) => e.id === 'back-squat')
    expect(squat?.disciplineId).toBe('demo-track')
    const sprint = d.programs[0]
    for (const w of sprint?.weeks ?? []) for (const day of w.days) expect(day.disciplineId).toBe('demo-track')
    const ids = new Set(d.exercises.map((e) => e.id))
    for (const w of sprint?.weeks ?? [])
      for (const day of w.days) for (const b of day.blocks) expect(ids.has(b.exerciseId)).toBe(true)
  })

  test('all three sports: every program is valid and keeps its own disciplines; sessions and goals on request', () => {
    const d = buildDemo({ sports: ['gym', 'swim', 'track'], withSessions: true, today, now })
    expect(d.disciplines).toHaveLength(3)
    expect(d.programs).toHaveLength(4)
    for (const p of d.programs) expect(Program.safeParse(p).success).toBe(true)
    const strengthDay = d.programs.find((p) => p.templateId === 'sprinter-100')?.weeks[0]?.days[1]
    expect(strengthDay?.disciplineId).toBe('demo-gym')
    expect(d.sessions.length).toBe(25)
    expect(d.sessions.every((s) => s.date < today && s.status === 'done')).toBe(true)
    expect(d.goals.map((g) => g.id)).toEqual(['demo-goal-gym', 'demo-goal-swim', 'demo-goal-track'])
    // Same input, same demo.
    expect(buildDemo({ sports: ['gym', 'swim', 'track'], withSessions: true, today, now }).sessions).toEqual(d.sessions)
  })

  test('removal takes the demo away but keeps what the user built on it', () => {
    const d = buildDemo({ sports: ['gym', 'swim'], withSessions: true, today, now })
    const own = {
      id: 'mine',
      date: today,
      title: 'My swim',
      disciplineId: 'demo-swim',
      entries: [{ id: 'x', exerciseId: 'swim-free', sets: [{ done: true, distance: 100, time: 95 }] }],
      status: 'done' as const,
    }
    const r = demoRemoval({ ...d, sessions: [...d.sessions, own] })
    expect(r.sessions).toHaveLength(d.sessions.length)
    expect(r.programs).toHaveLength(d.programs.length)
    expect(r.goals).toHaveLength(2)
    expect(r.exercises).not.toContain('swim-free')
    expect(r.exercises).toContain('back-squat')
    expect(r.disciplines).toEqual(['demo-gym'])
  })

  test('over the library of its sport, it uses the exercises there and removal leaves them all', () => {
    const library = buildPreset({
      sports: ['gym'],
      withPrograms: true,
      library: { exercises: [], disciplines: [] },
      exerciseLanguage: 'fr',
    })
    const d = buildDemo({ sports: ['gym'], withSessions: true, today, now, library })
    expect(d.disciplines).toEqual([])
    const ids = new Set([...library.exercises, ...d.exercises].map((e) => e.id))
    expect(ids.size).toBe(library.exercises.length + d.exercises.length)
    expect(d.exercises.map((e) => e.id)).not.toContain('back-squat')
    const used = [
      ...d.programs.flatMap((p) => p.weeks.flatMap((w) => w.days.flatMap((day) => day.blocks))),
      ...d.sessions.flatMap((s) => s.entries),
      ...d.goals,
    ].map((x) => x.exerciseId)
    expect(used).toContain('preset-back-squat')
    for (const id of used) expect(ids.has(id ?? '')).toBe(true)
    const days = d.programs.flatMap((p) => p.weeks.flatMap((w) => w.days))
    for (const x of [...days, ...d.sessions, ...d.exercises]) expect(x.disciplineId).toBe('preset-gym')
    const all = {
      disciplines: library.disciplines,
      exercises: [...library.exercises, ...d.exercises],
      programs: [...library.programs, ...d.programs],
      sessions: d.sessions,
      goals: d.goals,
    }
    const r = demoRemoval(all)
    expect(r.exercises).toEqual(d.exercises.map((e) => e.id))
    expect(r.programs).toEqual(d.programs.map((p) => p.id))
    expect(r.disciplines).toEqual([])
  })

  test('a demo loaded before keeps its own records when it is loaded again', () => {
    const old = buildDemo({ sports: ['gym'], withSessions: false, today, now })
    const again = buildDemo({ sports: ['gym'], withSessions: false, today, now, library: old })
    expect(again.exercises.map((e) => e.id)).toEqual(old.exercises.map((e) => e.id))
  })

  test('each sport brings its whole library, not a sample', () => {
    expect(demoContents('gym').exercises).toBeGreaterThan(280)
    expect(demoContents('gym').programs.some((n) => n.startsWith('Push Pull Legs'))).toBe(true)
    expect(demoContents('swim').exercises).toBeGreaterThan(60)
    expect(demoContents('track').exercises).toBeGreaterThan(60)
  })

  test('a demo loaded in another language is completed by the library without a second copy of its exercises', () => {
    const demo = buildDemo({ sports: ['gym', 'swim', 'track'], withSessions: false, today, now })
    const exercises = demo.exercises.map((e) => ({ ...e, name: `Autre nom ${e.id}` }))
    const added = buildPreset({
      sports: ['gym', 'swim', 'running'],
      withPrograms: true,
      library: { exercises, disciplines: demo.disciplines },
      exerciseLanguage: 'en',
    })
    const ids = new Set(added.exercises.map((e) => e.id))
    for (const slug of Object.values(PRESET_TWINS)) expect(ids.has(`preset-${slug}`)).toBe(false)
  })

  test('an exercise and its twin in the presets are measured the same way', () => {
    for (const [id, slug] of Object.entries(PRESET_TWINS)) {
      const demo = DEMO_EXERCISES.find((e) => e.id === id)
      const preset = PRESET_EXERCISES.find((e) => e.slug === slug)
      expect(preset).toBeDefined()
      expect([id, demo?.metric, demo?.distance]).toEqual([id, preset?.metric as never, preset?.distance as never])
    }
  })
})
