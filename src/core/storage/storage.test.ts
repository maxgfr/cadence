import { describe, expect, test } from 'bun:test'
import { openDB } from 'idb'
import { sessionFromDay } from '../model/program.ts'
import {
  BACKUP_VERSION,
  type Backup,
  type Day,
  DEFAULT_SETTINGS,
  EXERCISE_PHOTO_MAX,
  Exercise,
} from '../model/schemas.ts'
import { entry, IDX, must, program as preset, session, set } from '../testkit.test.ts'
import {
  applyImport,
  BACKUP_PARTS,
  BackupError,
  exportBackup,
  importBackup,
  parseBackup,
  partsOf,
  sessionsCsv,
  undone,
  withUnsaved,
} from './backup.ts'
import { idbStore } from './idb.ts'
import { nameDays, needsGoalMigration } from './migrate.ts'
import { memoryStore, type Store } from './store.ts'

let n = 0
const stores: [string, () => Promise<Store>][] = [
  ['memory', async () => memoryStore()],
  ['indexeddb', () => idbStore(`cadence-test-${n++}`)],
]

for (const [name, make] of stores) {
  describe(`${name} store`, () => {
    test('put, list, remove', async () => {
      const s = await make()
      const p = preset('beginner-full-body')
      await s.put('programs', p)
      expect((await s.all('programs')).map((x) => x.id)).toEqual([p.id])
      await s.put('programs', { ...p, name: 'Renamed' })
      expect((await s.all('programs'))[0]?.name).toBe('Renamed')
      await s.remove('programs', p.id)
      expect(await s.all('programs')).toEqual([])
    })

    test('notes are kept, exported, and read back', async () => {
      const s = await make()
      const note = { id: 'n1', text: 'Seat at 4 on the leg press', createdAt: '2026-11-06T10:00:00.000Z' }
      await s.put('notes', note)
      expect(await s.all('notes')).toEqual([note])
      const b = parseBackup(JSON.stringify(await exportBackup(s)))
      expect(b.notes).toEqual([note])
      await s.remove('notes', note.id)
      await importBackup(s, b)
      expect(await s.all('notes')).toEqual([note])
    })

    test('settings and secrets', async () => {
      const s = await make()
      expect(await s.getSettings()).toBeUndefined()
      await s.putSettings({ ...DEFAULT_SETTINGS, mode: 'advanced' })
      expect((await s.getSettings())?.mode).toBe('advanced')
      await s.putSecret('ai.key', 'sk-test')
      expect(await s.getSecret('ai.key')).toBe('sk-test')
      await s.putSecret('ai.key', '')
      expect(await s.getSecret('ai.key')).toBeUndefined()
    })

    test('export → import round trip leaves secrets out and on the device', async () => {
      const a = await make()
      const program = preset('sprinter-100')
      const sess = session('2026-10-10', [entry('back-squat', [set({ weight: 100, reps: 5 })])])
      await a.put('programs', program)
      await a.put('sessions', sess)
      await a.put('goals', {
        id: 'g',
        kind: 'frequency',
        target: 3,
        deadline: '2026-12-01',
        createdAt: '2026-10-01T00:00:00Z',
      })
      await a.put('disciplines', { id: 'climb', name: 'Climbing', color: 'orange' })
      await a.put('exercises', { id: 'my-ex', name: 'Sled push', disciplineId: 'climb', metric: 'time' })
      await a.putSettings({ ...DEFAULT_SETTINGS, weightUnit: 'lb', onboarded: true })
      await a.putSecret('ai.key', 'sk-secret')

      const backup = await exportBackup(a, new Date('2026-10-16T00:00:00Z'))
      const text = JSON.stringify(backup)
      expect(text).not.toContain('sk-secret')

      const b = await make()
      await b.putSecret('ai.key', 'sk-other')
      await importBackup(b, parseBackup(text))
      expect(await b.all('programs')).toEqual([program])
      expect(await b.all('sessions')).toEqual([sess])
      expect((await b.all('exercises'))[0]?.name).toBe('Sled push')
      expect((await b.all('disciplines'))[0]?.name).toBe('Climbing')
      expect((await b.getSettings())?.weightUnit).toBe('lb')
      expect(await b.getSecret('ai.key')).toBe('sk-other')
      expect(await exportBackup(b, new Date('2026-10-16T00:00:00Z'))).toEqual(backup)
    })
  })
}

describe('parseBackup', () => {
  test('refuses what is not a valid backup, saying why', () => {
    expect(() => parseBackup('nope')).toThrow(BackupError)
    expect(() => parseBackup('{"app":"other"}')).toThrow('not a Cadence backup')
    expect(() => parseBackup('{"app":"cadence","version":99}')).toThrow('format version 99')
    expect(() =>
      parseBackup(
        JSON.stringify({
          app: 'cadence',
          version: 1,
          exportedAt: 'x',
          settings: {},
          exercises: [],
          programs: [],
          sessions: [{ id: 1 }],
          goals: [],
        }),
      ),
    ).toThrow('damaged')
  })

  test('goals of version 3 on a lift or a time are read as exercise goals', async () => {
    const v3 = { ...(await exportBackup(memoryStore())), version: 3 }
    const goal = (kind: string) => ({
      id: kind,
      kind,
      exerciseId: 'back-squat',
      target: 120,
      deadline: '2026-12-01',
      createdAt: 'x',
    })
    const b = parseBackup(JSON.stringify({ ...v3, goals: [goal('e1rm'), goal('best_time')] }))
    expect(b.goals.map((g) => g.kind)).toEqual(['exercise', 'exercise'])
    expect(needsGoalMigration([goal('e1rm')])).toBe(true)
    expect(needsGoalMigration(b.goals)).toBe(false)
  })

  test('a version 2 backup reads as it is, its programs laid out in weeks', async () => {
    const store = memoryStore()
    await store.put('programs', preset('beginner-full-body'))
    const b = parseBackup(JSON.stringify({ ...(await exportBackup(store)), version: 2 }))
    expect(b.programs).toHaveLength(1)
    expect(b.version).toBe(BACKUP_VERSION)
    expect(b.programs.every((p) => p.layout === undefined)).toBe(true)
  })
})

describe('a program saved with a session left without a name', () => {
  const at = '2026-12-01T10:00:00.000Z'
  const day = (id: string, name: string): Day => ({ id, name, blocks: [] })
  const program = (id: string, days: Day[], week = 'Week 1') => ({
    id,
    name: 'My split',
    goal: '',
    source: 'manual' as const,
    weeks: [{ id: 'w', name: week, days }],
    createdAt: at,
    updatedAt: at,
  })

  test('is read back from its backup, the session named by its place', async () => {
    const store = memoryStore()
    await store.put('programs', { ...program('set', [day('a', 'Legs'), day('b', '')]), layout: 'sessions' })
    await store.put('programs', program('plan', [day('c', '  ')]))
    await store.put('notes', { id: 'n', text: 'Seat at 4', createdAt: at })
    const b = parseBackup(JSON.stringify(await exportBackup(store)))
    expect(b.programs.map((p) => p.weeks[0]?.days.map((d) => d.name))).toEqual([['Legs', 'Session 2'], ['Day 1']])
    expect(b.programs[0]?.updatedAt).toBe(at)
    expect(b.notes).toHaveLength(1)
  })

  test('so is one whose duplicated week has too long a name', async () => {
    const store = memoryStore()
    await store.put('programs', program('plan', [day('c', 'Legs')], `${'w'.repeat(60)} (copy)`))
    const b = parseBackup(JSON.stringify(await exportBackup(store)))
    expect(b.programs[0]?.weeks[0]?.name).toBe('w'.repeat(60))
  })

  test('a program that has all its names stays the same object', () => {
    const p = program('plan', [day('c', 'Legs')])
    expect(nameDays([p])[0]).toBe(p)
  })
})

test('what the app lets an athlete save is read back from its backup, whatever its size', async () => {
  const s = memoryStore()
  const p = preset('beginner-full-body')
  const [week, ...weeks] = p.weeks
  const [day, ...days] = must(week).days
  // Names as long as their fields take, and a skipping rope's reps, planned and logged.
  const long = { ...must(day), name: 'd'.repeat(60) }
  long.blocks = long.blocks.map((b) => ({ ...b, reps: 600 }))
  const program = { ...p, weeks: [{ ...must(week), name: 'w'.repeat(60), days: [long, ...days] }, ...weeks] }
  const logged = sessionFromDay(program, { programId: p.id, week: 0, day: 0 }, IDX, () => undefined, '2026-12-01')
  logged.entries = [entry('back-squat', [set({ reps: 1500 })])]
  await s.put('programs', program)
  await s.put('sessions', logged)
  const back = parseBackup(JSON.stringify(await exportBackup(s)))
  expect(back.programs).toEqual([program])
  expect(back.sessions).toEqual([logged])
})

describe('an exercise photo', () => {
  const exercise = { id: 'e', name: 'Leg press', metric: 'weight_reps' as const }
  const photo = 'data:image/jpeg;base64,/9j/4AAQ'

  test('is a JPEG within its limit, and nothing else', () => {
    expect(Exercise.safeParse({ ...exercise, photo }).success).toBe(true)
    for (const bad of [
      'https://example.com/machine.jpg',
      'data:image/svg+xml;base64,PHN2Zy8+',
      'data:text/html;base64,PGI+',
      `data:image/jpeg;base64,${'A'.repeat(EXERCISE_PHOTO_MAX)}`,
    ])
      expect(Exercise.safeParse({ ...exercise, photo: bad }).success).toBe(false)
  })

  test('travels in a backup, and a version 8 backup reads with none', async () => {
    const store = memoryStore()
    await store.put('exercises', { ...exercise, photo })
    const b = parseBackup(JSON.stringify(await exportBackup(store)))
    expect(b.exercises[0]?.photo).toBe(photo)
    const v8 = await exportBackup(memoryStore())
    const old = parseBackup(JSON.stringify({ ...v8, version: 8, exercises: [exercise] }))
    expect(old.version).toBe(BACKUP_VERSION)
    expect(old.exercises[0]?.photo).toBeUndefined()
  })
})

test('a version 7 backup reads with no notes, its sessions naming their days by position', async () => {
  const { notes: _none, ...v7 } = { ...(await exportBackup(memoryStore())), version: 7 }
  const ref = { programId: 'p', week: 0, day: 1 }
  const b = parseBackup(JSON.stringify({ ...v7, sessions: [{ ...session('2026-09-01', []), programRef: ref }] }))
  expect(b.version).toBe(BACKUP_VERSION)
  expect(b.notes).toEqual([])
  expect(b.sessions[0]?.programRef).toEqual(ref)
})

test('a version 4 backup reads with no language picked', async () => {
  const store = memoryStore()
  const v4 = { ...(await exportBackup(store)), version: 4 } as Record<string, unknown>
  const { language: _, ...settings } = v4.settings as Record<string, unknown>
  const b = parseBackup(JSON.stringify({ ...v4, settings }))
  expect(b.version).toBe(BACKUP_VERSION)
  expect(b.settings.language).toBeUndefined()
})

describe('version 1 backups', () => {
  test("fixed disciplines become the user's own, built-in exercises join the library", () => {
    const v1 = {
      app: 'cadence',
      version: 1,
      exportedAt: '2026-10-16T00:00:00Z',
      settings: { mode: 'normal', onboarded: true },
      exercises: [{ id: 'my-run', name: 'Hill run', discipline: 'run', metric: 'distance_time' }],
      programs: [
        {
          id: 'p',
          name: 'Mine',
          goal: '',
          disciplines: ['strength'],
          source: 'manual',
          createdAt: 'x',
          updatedAt: 'x',
          weeks: [
            {
              id: 'w',
              days: [
                {
                  id: 'd',
                  name: 'Legs',
                  discipline: 'strength',
                  blocks: [{ id: 'b', exerciseId: 'back-squat', sets: 3 }],
                },
              ],
            },
          ],
        },
      ],
      sessions: [
        {
          id: 's',
          date: '2026-10-10',
          title: 'Swim',
          discipline: 'swim',
          status: 'done',
          entries: [{ id: 'e', exerciseId: 'swim-free', sets: [] }],
        },
        { id: 't', date: '2026-10-11', title: 'Other', discipline: 'other', status: 'done', entries: [] },
      ],
      goals: [
        { id: 'g', kind: 'weekly_volume', discipline: 'swim', target: 5000, deadline: '2026-12-01', createdAt: 'x' },
      ],
    }
    const b = parseBackup(JSON.stringify(v1))
    expect(b.version).toBe(BACKUP_VERSION)
    expect(b.disciplines.map((d) => d.name).sort()).toEqual(['Gym', 'Swimming', 'Track and field'])
    expect(b.exercises.find((e) => e.id === 'my-run')).toMatchObject({ disciplineId: 'demo-track', pace: 'km' })
    expect(b.exercises.find((e) => e.id === 'back-squat')?.disciplineId).toBe('demo-gym')
    expect(b.exercises.find((e) => e.id === 'swim-free')?.disciplineId).toBe('demo-swim')
    expect(b.programs[0]?.weeks[0]?.days[0]?.disciplineId).toBe('demo-gym')
    expect(b.sessions.map((s) => s.disciplineId)).toEqual(['demo-swim', undefined])
    expect(b.goals[0]).toMatchObject({ disciplineId: 'demo-swim', volume: 'distance' })
  })
})

describe('a backup of some parts', () => {
  const T1 = '2026-10-01T00:00:00.000Z'
  const T2 = '2026-10-02T00:00:00.000Z'
  const NOW = new Date('2026-11-01T00:00:00.000Z')
  const gym = { id: 'gym', name: 'Gym', color: 'blue' as const, updatedAt: T1 }
  const squat = { id: 'squat', name: 'Back squat', disciplineId: 'gym', metric: 'weight_reps' as const, updatedAt: T1 }
  const curl = { id: 'curl', name: 'Curl', disciplineId: 'gym', metric: 'weight_reps' as const, updatedAt: T1 }
  const program = {
    id: 'p1',
    name: 'Legs',
    goal: '',
    source: 'manual' as const,
    weeks: [{ id: 'w', days: [{ id: 'd', name: 'Legs', blocks: [{ id: 'b', exerciseId: 'squat', sets: 5 }] }] }],
    createdAt: T1,
    updatedAt: T1,
  }

  async function device() {
    const s = memoryStore()
    await s.put('disciplines', gym)
    await s.put('exercises', squat)
    await s.put('exercises', curl)
    await s.put('programs', program)
    await s.put('sessions', session('2026-10-10', [entry('squat', [set({ weight: 100, reps: 5 })])], { id: 's1' }))
    await s.put('notes', { id: 'n1', text: 'Seat at 4', createdAt: T1 })
    await s.putTombstone({ collection: 'sessions', id: 'gone', deletedAt: T1 })
    await s.putSettings({ ...DEFAULT_SETTINGS, weightUnit: 'lb', onboarded: true })
    return s
  }

  test('holds what was chosen and the exercises it uses, and says so; a whole backup does not', async () => {
    const s = await device()
    const b = parseBackup(JSON.stringify(await exportBackup(s, NOW, ['history'])))
    expect(b.parts).toEqual(['history'])
    expect(partsOf(b)).toEqual(['history'])
    expect(b.sessions.map((x) => x.id)).toEqual(['s1'])
    expect(b.programs).toEqual([])
    expect(b.notes).toEqual([])
    expect(b.exercises.map((x) => x.id)).toEqual(['squat'])
    expect(b.disciplines.map((x) => x.id)).toEqual(['gym'])
    expect(b.deleted).toEqual([])
    expect(b.settings).toEqual(DEFAULT_SETTINGS)

    const whole = await exportBackup(s, NOW)
    expect('parts' in whole).toBe(false)
    expect(whole.deleted).toHaveLength(1)
    expect(await exportBackup(s, NOW, BACKUP_PARTS)).toEqual(whole)
    expect(partsOf(whole)).toEqual([...BACKUP_PARTS])
  })

  test('a version 11 backup reads as whole', async () => {
    const v11 = { ...(await exportBackup(await device(), NOW)), version: 11 }
    const b = parseBackup(JSON.stringify(v11))
    expect(b.version).toBe(BACKUP_VERSION)
    expect(b.parts).toBeUndefined()
    expect(partsOf(b)).toEqual([...BACKUP_PARTS])
  })

  test('exercises named in another alphabet are told apart, accents and case still are not', async () => {
    const squat: Exercise = { id: 'squat-here', name: '深蹲', metric: 'weight_reps', updatedAt: T1 }
    const incline: Exercise = { id: 'incline-here', name: 'Développé incliné', metric: 'weight_reps', updatedAt: T1 }
    const lift = session('2026-10-05', [{ ...entry('x', [set({ reps: 5, weight: 50 })]), exerciseId: 'squat-here' }])
    const here: Backup = {
      ...(await exportBackup(memoryStore(), NOW)),
      exercises: [squat, incline],
      sessions: [lift],
    }
    const file: Backup = {
      ...here,
      exercises: [
        { id: 'plank-there', name: '平板支撑', metric: 'time', updatedAt: T2 },
        { id: 'incline-there', name: 'developpe incline', metric: 'weight_reps', updatedAt: T2 },
      ],
      sessions: [],
    }
    const { data } = applyImport(here, file, BACKUP_PARTS, 'add', NOW)
    expect(data.exercises.map((x) => [x.id, x.metric])).toEqual([
      ['squat-here', 'weight_reps'],
      ['incline-here', 'weight_reps'],
      ['plank-there', 'time'],
    ])
  })

  test('added: the newer of each record stays, nothing goes, and settings stay unless chosen', async () => {
    const here = await exportBackup(await device(), NOW)
    const mine = must(here.sessions[0])
    const file: Backup = {
      ...here,
      programs: [],
      notes: [],
      sessions: [
        { ...mine, title: 'Older', updatedAt: T1 },
        session('2026-10-12', [entry('curl', [set({ reps: 10 })])], { id: 's2', updatedAt: T2 }),
      ],
      settings: { ...DEFAULT_SETTINGS, weightUnit: 'kg' },
    }
    const local = { ...here, sessions: [{ ...mine, updatedAt: T2 }] }
    const plan = applyImport(local, file, ['history', 'programs', 'notes'], 'add', NOW)
    expect(plan.puts.sessions.map((x) => x.id)).toEqual(['s2'])
    expect(plan.puts.programs).toEqual([])
    expect(plan.puts.exercises).toEqual([])
    expect(Object.values(plan.removes).flat()).toEqual([])
    expect(plan.settings).toBeUndefined()
    expect(plan.counts.sessions).toBe(1)

    const newer = applyImport(
      here,
      { ...file, sessions: [{ ...mine, title: 'Newer', updatedAt: T2 }] },
      BACKUP_PARTS,
      'add',
    )
    expect(newer.puts.sessions.map((x) => x.title)).toEqual(['Newer'])
    expect(newer.settings).toMatchObject({ weightUnit: 'kg', onboarded: true })
  })

  test("an exercise or discipline named as the device's is reused, and what uses it follows", async () => {
    const here = await exportBackup(await device(), NOW)
    const file: Backup = {
      ...here,
      parts: ['history'],
      disciplines: [{ id: 'other-gym', name: 'gym', color: 'red' }],
      exercises: [
        { id: 'other-squat', name: 'Back Squat', disciplineId: 'other-gym', metric: 'weight_reps' },
        { id: 'deadlift', name: 'Deadlift', disciplineId: 'other-gym', metric: 'weight_reps' },
      ],
      programs: [],
      notes: [],
      sessions: [
        session('2026-10-14', [entry('other-squat', [set()]), entry('deadlift', [set()])], {
          id: 's3',
          disciplineId: 'other-gym',
          updatedAt: T1,
        }),
      ],
    }
    const plan = applyImport(here, file, ['history'], 'add', NOW)
    const s3 = must(plan.puts.sessions[0])
    expect(s3.disciplineId).toBe('gym')
    expect(s3.entries.map((e) => e.exerciseId)).toEqual(['squat', 'deadlift'])
    expect(s3.updatedAt).toBe(NOW.toISOString())
    // Only the missing exercise comes, on the device's discipline; no discipline is added.
    expect(plan.puts.exercises).toEqual([
      { id: 'deadlift', name: 'Deadlift', disciplineId: 'gym', metric: 'weight_reps', updatedAt: NOW.toISOString() },
    ])
    expect(plan.puts.disciplines).toEqual([])
  })

  test("a discipline that comes with the app is the device's in another language", async () => {
    const base = await exportBackup(await device(), NOW)
    const here: Backup = { ...base, disciplines: [{ id: 'preset-running', name: 'Course à pied', color: 'red' }] }
    const file: Backup = { ...here, disciplines: [{ id: 'other-run', name: 'Running', color: 'red' }] }
    const { data } = applyImport(here, file, BACKUP_PARTS, 'add', NOW)
    expect(data.disciplines.map((d) => d.id)).toEqual(['preset-running'])
  })

  test('replaced: only the chosen collections change, and exercises still used stay', async () => {
    const here = await exportBackup(await device(), NOW)
    const file: Backup = {
      ...here,
      parts: ['exercises', 'history'],
      exercises: [{ ...curl, name: 'Biceps curl', updatedAt: T2 }],
      disciplines: [gym],
      sessions: [session('2026-10-20', [entry('curl', [set()])], { id: 's4', updatedAt: T1 })],
      programs: [],
      notes: [],
    }
    const plan = applyImport(here, file, BACKUP_PARTS, 'replace', NOW)
    expect(plan.removes.sessions).toEqual(['s1'])
    expect(plan.puts.sessions.map((x) => x.id)).toEqual(['s4'])
    // The device's program still uses the squat, so it stays.
    expect(plan.removes.exercises).toEqual([])
    expect(applyImport(here, { ...file, programs: [] }, BACKUP_PARTS, 'replace', NOW).removes.exercises).toEqual([])
    expect(applyImport({ ...here, programs: [] }, file, BACKUP_PARTS, 'replace', NOW).removes.exercises).toEqual([
      'squat',
    ])
    expect(plan.puts.exercises.map((x) => x.name)).toEqual(['Biceps curl'])
    expect(plan.removes.programs).toEqual([])
    expect(plan.removes.notes).toEqual([])
    expect(plan.puts.programs).toEqual([])
    expect(plan.removes.disciplines).toEqual([])
    expect(plan.settings).toBeUndefined()
  })

  test('what was deleted here since comes back dated now, so a sync keeps it', async () => {
    const here = await exportBackup(await device(), NOW)
    const back = session('2026-10-01', [], { id: 'gone', updatedAt: '2026-09-30T00:00:00.000Z' })
    const plan = applyImport(here, { ...here, sessions: [back] }, ['history'], 'add', NOW)
    expect(plan.puts.sessions).toEqual([{ ...back, updatedAt: NOW.toISOString() }])
  })
})

describe('undoing an erase or an import', () => {
  const T1 = '2026-12-01T10:00:00.000Z'
  const T2 = '2026-12-02T10:00:00.000Z'
  const T3 = '2026-12-03T10:00:00.000Z'
  const note = (id: string, updatedAt = T1, text = id) => ({ id, text, createdAt: T1, updatedAt })
  const data = async (p: Partial<Backup>): Promise<Backup> => ({ ...(await exportBackup(memoryStore())), ...p })
  const ids = (list: readonly { id: string }[]) => list.map((x) => x.id).sort()

  test('nothing saved since: everything is as it was', async () => {
    const before = await data({
      notes: [note('a'), note('b')],
      settings: { ...DEFAULT_SETTINGS, weightUnit: 'lb', updatedAt: T1 },
      deleted: [{ collection: 'notes', id: 'gone', deletedAt: T1 }],
    })
    const after = await data({ notes: [note('b', T2, 'From the file'), note('c')] })
    expect(undone(before, after, structuredClone(after))).toEqual({ ...before, exportedAt: after.exportedAt })
  })

  test('what was saved, changed or deleted since stays so', async () => {
    const before = await data({ notes: [note('a'), note('b'), note('c')] })
    // An erase: then another tab writes a note, and a sync brings back an older version of one.
    const erased = await data({})
    const since = await data({ notes: [note('new', T2), note('a', '2026-11-01T10:00:00.000Z', 'Older')] })
    const back = undone(before, erased, since)
    expect(ids(back.notes)).toEqual(['a', 'b', 'c', 'new'])
    expect(back.notes.find((x) => x.id === 'a')?.text).toBe('a')

    // An import added to the data: then one of the notes is changed, and another deleted.
    const added = await data({ notes: [...before.notes, note('file')] })
    const deleted = [{ collection: 'notes' as const, id: 'b', deletedAt: T3 }]
    const then = await data({ notes: [note('a', T3, 'Changed'), note('c'), note('file')], deleted })
    const undoneImport = undone(before, added, then)
    expect(ids(undoneImport.notes)).toEqual(['a', 'c'])
    expect(undoneImport.notes.find((x) => x.id === 'a')?.text).toBe('Changed')
    expect(undoneImport.deleted).toEqual(deleted)
  })

  test('a setting changed since stays, the imported ones go back', async () => {
    const before = await data({ settings: { ...DEFAULT_SETTINGS, weightUnit: 'lb' } })
    const after = await data({ settings: { ...DEFAULT_SETTINGS, distanceUnit: 'yd' } })
    const now = await data({ settings: { ...DEFAULT_SETTINGS, distanceUnit: 'yd', theme: 'dark' } })
    expect(undone(before, after, now).settings).toMatchObject({ weightUnit: 'lb', distanceUnit: 'm', theme: 'dark' })
  })

  test('an imported exercise stays with a session logged on it since', async () => {
    const before = await data({})
    const gym = { id: 'gym', name: 'Gym', color: 'blue' as const }
    const row = { id: 'row', name: 'Row', disciplineId: 'gym', metric: 'weight_reps' as const }
    const curl = { id: 'curl', name: 'Curl', disciplineId: 'gym', metric: 'weight_reps' as const }
    const after = await data({ disciplines: [gym], exercises: [row, curl] })
    const back = undone(before, after, { ...after, sessions: [session('2026-12-02', [entry('row', [set()])])] })
    expect(back.sessions).toHaveLength(1)
    expect(ids(back.exercises)).toEqual(['row'])
    expect(ids(back.disciplines)).toEqual(['gym'])
  })
})

describe('what the browser refused to store', () => {
  const T1 = '2026-12-01T10:00:00.000Z'
  const T2 = '2026-12-02T10:00:00.000Z'
  const note = (id: string, text: string, updatedAt = T1) => ({ id, text, createdAt: T1, updatedAt })

  test('is in what leaves the device, with what another tab stored since', async () => {
    const store = memoryStore()
    await store.put('notes', note('same', 'As stored'))
    await store.put('notes', note('changed', 'Before'))
    await store.put('notes', note('deleted', 'Deleted on the screen'))
    await store.put('notes', note('tab', 'From another tab'))
    const stored = await exportBackup(store)
    const shown: Backup = {
      ...stored,
      notes: [note('same', 'As stored'), note('changed', 'After', T2), note('new', 'Not stored', T2)],
      deleted: [{ collection: 'notes', id: 'deleted', deletedAt: T2 }],
    }
    const all = parseBackup(JSON.stringify(withUnsaved(stored, shown)))
    expect(all.notes.map((x) => x.text).sort()).toEqual(['After', 'As stored', 'From another tab', 'Not stored'])
    expect(all.deleted.map((d) => d.id)).toEqual(['deleted'])
  })

  test('a setting of another version does not make a backup that cannot be read back', async () => {
    const store = memoryStore()
    await store.putSettings({ ...DEFAULT_SETTINGS, weightUnit: 'lb', theme: 'sepia' as 'dark' })
    const b = parseBackup(JSON.stringify(await exportBackup(store)))
    expect(b.settings).toMatchObject({ weightUnit: 'lb', theme: 'system' })
  })
})

describe('CSV', () => {
  test('one row per set, quoted where needed', () => {
    const csv = sessionsCsv(
      [session('2026-10-10', [entry('back-squat', [set({ weight: 100, reps: 5, rpe: 8 })])], { title: 'Legs, heavy' })],
      IDX,
      new Map([['demo-gym', { name: 'Gym' }]]),
    )
    const lines = csv.trim().split('\n')
    expect(lines[0]).toStartWith('date,session,discipline,exercise,set,reps,weight_kg')
    expect(lines[1]).toBe('2026-10-10,"Legs, heavy",Gym,Back squat,1,5,100,,,8,yes,,')
  })
})

describe('secrets at rest', () => {
  const records = async (dbName: string, storeName: string) => {
    const db = await openDB(dbName)
    const out: unknown[] = db.objectStoreNames.contains(storeName) ? await db.getAll(storeName) : []
    db.close()
    return out
  }
  /** Every record of the app's own database, whatever its store: secrets never go there. */
  const appRecords = async (name: string) => {
    const db = await openDB(name)
    const out: unknown[] = []
    for (const store of db.objectStoreNames) out.push(...(await db.getAll(store)))
    db.close()
    return out
  }
  const sealedRecord = async (name: string, key: string) => {
    const db = await openDB(`${name}-sealed`)
    const value = await db.get('kv', key)
    db.close()
    return value === undefined ? undefined : new Uint8Array(value as ArrayLike<number>)
  }
  const holdsClearText = (values: unknown[], text: string) =>
    values.some(
      (value) =>
        typeof value === 'string' ||
        (ArrayBuffer.isView(value) && new TextDecoder().decode(value as Uint8Array).includes(text)) ||
        JSON.stringify(value ?? null).includes(text),
    )

  test('are stored encrypted, apart from the data, and read back', async () => {
    const name = `cadence-test-${n++}`
    const s = await idbStore(name)
    await s.putSecret('ai.key', 'sk-live-123')
    const stored = await sealedRecord(name, 'ai.key')
    // llm-connect 3's sealed record: format version 3, then a pqbox XChaCha20-Poly1305 ciphertext ("PQB" header).
    expect(stored?.[0]).toBe(3)
    expect(new TextDecoder().decode(stored?.subarray(1, 4))).toBe('PQB')
    expect(holdsClearText(await records(`${name}-sealed`, 'kv'), 'sk-live-123')).toBe(false)
    expect(holdsClearText(await appRecords(name), 'sk-live-123')).toBe(false)
    expect(await s.getSecret('ai.key')).toBe('sk-live-123')
    // A fresh nonce on every write.
    await s.putSecret('ai.key', 'sk-live-123')
    expect(await sealedRecord(name, 'ai.key')).not.toEqual(stored)
    await s.putSecret('ai.key', '')
    expect(await sealedRecord(name, 'ai.key')).toBeUndefined()
  })

  test('are never written in clear text when encryption is unavailable', async () => {
    const name = `cadence-test-${n++}`
    ;(await openDB(`${name}-sealed`, 5)).close()
    const s = await idbStore(name)
    await expect(s.putSecret('ai.key', 'sk-live-123')).rejects.toThrow()
    expect(holdsClearText(await appRecords(name), 'sk-live-123')).toBe(false)
    expect(holdsClearText(await records(`${name}-sealed`, 'kv'), 'sk-live-123')).toBe(false)
  })

  test('sealed with a key that is gone read as missing', async () => {
    const name = `cadence-test-${n++}`
    await (await idbStore(name)).putSecret('ai.key', 'sk-live-123')
    const db = await openDB(`${name}-sealed`)
    await db.delete('kv', 'data-key')
    db.close()
    expect(await (await idbStore(name)).getSecret('ai.key')).toBeUndefined()
  })
})
