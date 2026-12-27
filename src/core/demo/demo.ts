import { messagesFor } from '../i18n/index.ts'
import { addDays } from '../model/dates.ts'
import type { Discipline, Exercise, ExerciseLanguage, Goal, Program, Session, SetLog } from '../model/schemas.ts'
import { PRESET_EXERCISES, PRESET_SPORTS, type PresetSlug, type PresetSport } from '../presets/catalog.ts'
import { buildPreset, isUntouchedDemo } from '../presets/presets.ts'
import { DEMO_EXERCISE_IDS, PRESET_TWINS } from './catalog.ts'

/**
 * The demo is example data and nothing else: ten weeks of sessions nobody did and a goal per sport, to see the records
 * and charts at work, all under `demo-*` ids so it can be taken away. What to train with comes from the presets.
 */

/** The preset exercises the example sessions of each sport are made of. */
export const DEMO_USES = {
  gym: ['back-squat', 'barbell-bench-press', 'pull-up'],
  swim: ['swim-freestyle', 'swim-kick'],
  running: ['run-60', 'run-100'],
} as const satisfies Record<PresetSport, readonly PresetSlug[]>

const USED_IDS: ReadonlySet<string> = new Set(Object.values(DEMO_USES).flatMap((s) => s.map((x) => `preset-${x}`)))
/** The sport of each exercise of the presets. */
const SPORT_OF: ReadonlyMap<string, PresetSport> = new Map(PRESET_EXERCISES.map((e) => [`preset-${e.slug}`, e.sport]))

export interface DemoData {
  disciplines: Discipline[]
  exercises: Exercise[]
  programs: Program[]
  sessions: Session[]
  goals: Goal[]
}

export interface DemoOptions {
  sports: readonly PresetSport[]
  today: string
  /** What the athlete already has: the examples are written with their exercises. */
  library: { exercises: readonly Exercise[]; disciplines: readonly Discipline[] }
  exerciseLanguage: ExerciseLanguage
  now?: Date
}

/** The name of each sport in the ids of its examples: those of the first demo, so loading them again adds nothing. */
const NAMES: Readonly<Record<PresetSport, string>> = { gym: 'gym', swim: 'swim', running: 'track' }

/** The sports whose examples are in this data. */
export const demoSports = (data: Pick<DemoData, 'sessions'>): PresetSport[] =>
  PRESET_SPORTS.filter((s) => data.sessions.some((x) => x.id.startsWith(`demo-session-${NAMES[s]}-`)))

/** A small deterministic wobble, so example data looks logged by a person without being random between loads. */
const wobble = (n: number) => Math.sin(n * 12.9898) * 0.5

/**
 * The example sessions and goals of these sports, with the few preset exercises (and their sports) they need that the
 * library lacks. Titles are written in the athlete's language for names.
 */
export function buildDemo({ sports, today, library, exerciseLanguage, now = new Date() }: DemoOptions): DemoData {
  const only = PRESET_SPORTS.filter((s) => sports.includes(s)).flatMap((s): readonly PresetSlug[] => DEMO_USES[s])
  const { disciplines, exercises, exerciseIds, disciplineIds } = buildPreset({ only, library, exerciseLanguage, now })
  const ex = (slug: PresetSlug) => exerciseIds.get(slug) ?? `preset-${slug}`
  // The athlete may keep these exercises under a discipline of their own: the sessions go with them.
  const disciplineAt = new Set([...library.disciplines, ...disciplines].map((d) => d.id))
  const disciplineOf = (sport: PresetSport): string | undefined => {
    const id = ex(DEMO_USES[sport][0])
    const own = library.exercises.find((e) => e.id === id)?.disciplineId
    return [own, disciplineIds[sport]].find((d) => d !== undefined && disciplineAt.has(d))
  }
  const data: DemoData = { disciplines, exercises, programs: [], sessions: [], goals: [] }
  const { days } = messagesFor(exerciseLanguage).presets.plans
  const done = (p: Omit<SetLog, 'done'>): SetLog => ({ ...p, done: true })
  const sets = (n: number, make: (i: number) => Omit<SetLog, 'done'>) =>
    Array.from({ length: n }, (_, i) => done(make(i + 1)))
  const session = (
    sport: PresetSport,
    week: number,
    date: string,
    title: string,
    logged: readonly (readonly [PresetSlug, SetLog[]])[],
    extra: Partial<Session>,
  ) => {
    const name = `${NAMES[sport]}-${week}`
    const disciplineId = disciplineOf(sport)
    data.sessions.push({
      id: `demo-session-${name}`,
      date,
      title,
      ...(disciplineId === undefined ? {} : { disciplineId }),
      entries: logged.map(([slug, s], i) => ({ id: `demo-e-${name}-${i + 1}`, exerciseId: ex(slug), sets: s })),
      status: 'done',
      ...extra,
    })
  }
  for (let w = 10; w >= 1; w--) {
    const monday = addDays(today, -7 * w)
    if (sports.includes('gym')) {
      const squat = 90 + (10 - w) * 2.5 - (w === 4 ? 5 : 0)
      session(
        'gym',
        w,
        monday,
        days.fullBodyA,
        [
          ['back-squat', sets(3, () => ({ weight: squat, reps: 5, rpe: 8 }))],
          ['barbell-bench-press', sets(3, () => ({ weight: 60 + (10 - w), reps: 5, rpe: 7.5 }))],
          ['pull-up', sets(3, (i) => ({ reps: 6 + Math.floor((10 - w) / 3) - (i === 3 ? 1 : 0) }))],
        ],
        { duration: 60, rpe: 7 },
      )
    }
    if (sports.includes('swim')) {
      session(
        'swim',
        w,
        addDays(monday, 2),
        days.aerobicBase,
        [
          ['swim-freestyle', [done({ distance: 400, time: 440 - (10 - w) * 4 })]],
          [
            'swim-freestyle',
            sets(8, (i) => ({ distance: 100, time: 102 - (10 - w) * 0.8 + wobble(w * 8 + i - 1) * 3 })),
          ],
          ['swim-kick', sets(4, () => ({ distance: 50, time: 62 }))],
        ],
        { duration: 50, rpe: 6 },
      )
    }
    if (sports.includes('running') && w % 2 === 0) {
      session(
        'running',
        w,
        addDays(monday, 4),
        days.maxVelocity,
        [
          ['run-60', sets(3, (i) => ({ time: 8.1 - (10 - w) * 0.04 + wobble(w * 3 + i) * 0.1 }))],
          ['run-100', [done({ time: 13.2 - (10 - w) * 0.07 + wobble(w) * 0.1 })]],
        ],
        { duration: 70, rpe: 8 },
      )
    }
  }
  const goal = (sport: PresetSport, slug: PresetSlug, target: number) =>
    data.goals.push({
      id: `demo-goal-${NAMES[sport]}`,
      kind: 'exercise',
      exerciseId: ex(slug),
      target,
      deadline: addDays(today, 60),
      createdAt: new Date(now.getTime() - 70 * 86_400_000).toISOString(),
    })
  if (sports.includes('gym')) goal('gym', 'back-squat', 140)
  if (sports.includes('swim')) goal('swim', 'swim-freestyle', 90)
  if (sports.includes('running')) goal('running', 'run-100', 12.4)
  return data
}

/**
 * What removing the demo deletes: the example sessions and goals, and the programs an older demo brought unless the
 * athlete changed them or trained on them. The exercises and disciplines it brought go too when nothing uses them,
 * unless more of the presets of their sport is there: a library added on purpose stays whole.
 *
 * What the demo brought is told by its date: written in one go with its sessions (the older demo dated nothing). An
 * exercise added on its own, or changed since, has another date and stays.
 */
export function demoRemoval(data: DemoData): { [K in keyof DemoData]: string[] } {
  const isDemo = (x: { id: string }) => x.id.startsWith('demo-')
  const sessions = data.sessions.filter((s) => !isDemo(s))
  const goals = data.goals.filter((g) => !isDemo(g))
  const trained = new Set(sessions.map((s) => s.programRef?.programId))
  const programs = data.programs.filter((p) => !isUntouchedDemo(p) || trained.has(p.id))
  const loads = new Set(data.sessions.flatMap((s) => (isDemo(s) && s.updatedAt !== undefined ? [s.updatedAt] : [])))
  const brought = (x: { id: string; updatedAt?: string | undefined }) =>
    x.id.startsWith('preset-') ? x.updatedAt !== undefined && loads.has(x.updatedAt) : x.updatedAt === undefined

  const usedExercises = new Set<string | undefined>([
    ...sessions.flatMap((s) => s.entries.map((e) => e.exerciseId)),
    ...programs.flatMap((p) => p.weeks.flatMap((w) => w.days.flatMap((d) => d.blocks.map((b) => b.exerciseId)))),
    ...goals.map((g) => g.exerciseId),
  ])
  // The sports with more of the presets than the examples need: added on purpose.
  const libraries = new Set(
    data.exercises.flatMap((e) =>
      e.id.startsWith('preset-') && !USED_IDS.has(e.id) ? (SPORT_OF.get(e.id) ?? []) : [],
    ),
  )
  const ids = new Set(data.exercises.map((e) => e.id))
  const twins: Readonly<Record<string, string>> = PRESET_TWINS
  // An exercise of the older demo is part of such a library only when it stands in it for a preset.
  const inLibrary = (id: string) => {
    const preset = id.startsWith('preset-') ? id : `preset-${twins[id]}`
    const sport = SPORT_OF.get(preset)
    return sport !== undefined && libraries.has(sport) && (preset === id || !ids.has(preset))
  }
  const exercises = data.exercises.filter((e) => {
    const fromDemo = DEMO_EXERCISE_IDS.has(e.id) || USED_IDS.has(e.id)
    return !fromDemo || !brought(e) || inLibrary(e.id) || usedExercises.has(e.id)
  })
  const usedDisciplines = new Set<string | undefined>([
    ...exercises.map((e) => e.disciplineId),
    ...sessions.map((s) => s.disciplineId),
    ...programs.flatMap((p) => p.weeks.flatMap((w) => w.days.map((d) => d.disciplineId))),
    ...goals.map((g) => g.disciplineId),
  ])
  const disciplines = data.disciplines.filter(
    (d) =>
      usedDisciplines.has(d.id) ||
      !brought(d) ||
      !(isDemo(d) || PRESET_SPORTS.some((s) => d.id === `preset-${s}` && !libraries.has(s))),
  )
  const gone = (all: readonly { id: string }[], kept: readonly { id: string }[]) => {
    const ids = new Set(kept.map((x) => x.id))
    return all.filter((x) => !ids.has(x.id)).map((x) => x.id)
  }
  return {
    disciplines: gone(data.disciplines, disciplines),
    exercises: gone(data.exercises, exercises),
    programs: gone(data.programs, programs),
    sessions: gone(data.sessions, sessions),
    goals: gone(data.goals, goals),
  }
}
