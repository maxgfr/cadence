import { PRESET_TWINS } from '../demo/catalog.ts'
import { currentMessages, LOCALES, type Messages, messagesFor } from '../i18n/index.ts'
import { normalizeName } from '../library/exercises.ts'
import type { Block, Day, Discipline, Exercise, ExerciseLanguage, Program, SetTarget, Week } from '../model/schemas.ts'
import {
  PRESET_COLORS,
  PRESET_EXERCISES,
  PRESET_SPORTS,
  type PresetExercise,
  type PresetSlug,
  type PresetSport,
} from './catalog.ts'
import {
  type AddBlock,
  type BlockSpec,
  beginnerFullBody,
  fiveThreeOne,
  type Plan,
  sprinter100,
  swim1500,
} from './plans.ts'

export type PresetId = keyof Messages['presets']['programs']
type Build = (b: AddBlock, d: (name: string, blocks: Block[]) => Day, names: ExerciseLanguage) => Day[]

interface PresetSessions {
  id: PresetId
  sport: PresetSport
  /** A set of sessions done in any order, again and again. */
  build: Build
}
interface PresetPlan {
  id: PresetId
  sport: PresetSport
  /** Weeks that progress to an end. */
  plan: Plan
}
export type PresetProgram = PresetSessions | PresetPlan

const rpe = (value: number) => ({ kind: 'rpe' as const, value })

/** A pyramid by effort, `[reps, RPE]` for each set. */
const pyramid = (sets: readonly (readonly [number, number])[], rest: number, notes: string): BlockSpec => {
  const perSet: SetTarget[] = sets.map(([reps, value]) => ({ reps, value }))
  const [first] = sets
  return { reps: first?.[0] ?? 1, intensity: rpe(first?.[1] ?? 1), perSet, rest, notes }
}

/** A double progression: the bottom of the range is the target, the top is when the load goes up. */
const range = (low: number, high: number, intensity: number, rest: number, ...extra: string[]): BlockSpec => ({
  reps: low,
  intensity: rpe(intensity),
  rest,
  notes: [...extra, currentMessages().presets.notes.repRange(low, high)].join(' '),
})

/** A block planned in case there is time: offered during the session, added by the athlete if they want it. */
const optional = (spec: BlockSpec): BlockSpec => ({ ...spec, optional: true })

export const PRESET_PROGRAMS: readonly PresetProgram[] = [
  {
    id: 'gym-machines-ppl',
    sport: 'gym',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      return [
        d(days.push, [
          b('machine-chest-press', 4, range(6, 10, 8, 150, notes.rampUp)),
          b('incline-machine-press', 4, range(8, 12, 8, 120)),
          b('seated-dip-machine', 3, range(8, 12, 8, 120)),
          b('pec-deck', 4, range(10, 15, 9, 90)),
          b('machine-lateral-raise', 4, range(12, 20, 9, 90)),
          b('triceps-pushdown', 4, range(10, 15, 9, 90)),
          b('overhead-triceps-extension', 3, optional(range(10, 15, 9, 90, notes.onCable))),
          b('ab-crunch-machine', 3, optional(range(10, 15, 8, 60))),
        ]),
        d(days.pull, [
          b('lat-pulldown', 4, range(8, 12, 8, 150, notes.rampUp)),
          b('machine-row', 4, range(8, 12, 8, 150)),
          b('reverse-pec-deck', 4, range(12, 20, 9, 90)),
          b('machine-lateral-raise', 4, range(12, 20, 9, 90)),
          b('machine-biceps-curl', 4, range(10, 15, 9, 90)),
          b('shrug', 3, range(10, 15, 9, 60)),
          b('lower-back-machine', 3, optional(range(12, 15, 8, 90))),
          b('machine-high-row', 3, optional(range(8, 12, 8, 120))),
          b('hammer-curl', 3, optional(range(10, 15, 9, 60, notes.withRope))),
          b('ab-crunch-machine', 3, optional(range(10, 15, 8, 60))),
        ]),
        d(days.legs, [
          b('leg-press', 4, range(10, 15, 8, 180, notes.rampUp)),
          b('leg-extension', 4, range(10, 15, 9, 90)),
          b('lying-leg-curl', 5, range(10, 15, 9, 90)),
          b('hip-adduction-machine', 4, range(12, 15, 8, 90)),
          b('hip-abduction-machine', 4, range(12, 15, 8, 60)),
          b('standing-calf-raise', 5, range(10, 15, 9, 90, notes.pauseInStretch)),
          b('ab-crunch-machine', 3, optional(range(10, 15, 8, 60))),
        ]),
      ]
    },
  },
  {
    id: 'gym-machines-full-body',
    sport: 'gym',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      return [
        d(days.fullBodyA, [
          b('leg-press', 3, range(8, 12, 8, 180, notes.rampUp)),
          b('machine-chest-press', 3, range(6, 10, 8, 150)),
          b('lat-pulldown', 3, range(8, 12, 8, 150)),
          b('seated-leg-curl', 2, range(10, 15, 9, 90)),
          b('machine-lateral-raise', 3, range(12, 20, 9, 90)),
          b('triceps-pushdown', 2, range(10, 15, 9, 90)),
          b('standing-calf-raise', 2, range(10, 15, 9, 90, notes.pauseInStretch)),
        ]),
        d(days.fullBodyB, [
          b('hack-squat', 3, range(8, 12, 8, 180, notes.rampUp)),
          b('machine-row', 3, range(8, 12, 8, 150)),
          b('incline-machine-press', 3, range(8, 12, 8, 120)),
          b('lying-leg-curl', 2, range(10, 15, 9, 90)),
          b('overhead-triceps-extension', 2, range(10, 15, 9, 90)),
          b('machine-biceps-curl', 2, range(10, 15, 9, 90)),
          b('standing-calf-raise', 2, range(10, 15, 9, 90, notes.pauseInStretch)),
          b('ab-crunch-machine', 2, range(10, 15, 8, 60)),
        ]),
        d(days.fullBodyC, [
          b('machine-shoulder-press', 3, range(8, 12, 8, 120, notes.rampUp)),
          b('machine-high-row', 3, range(8, 12, 8, 120)),
          b('leg-extension', 3, range(10, 15, 9, 90)),
          b('hip-thrust-machine', 2, range(8, 12, 8, 120)),
          b('seated-leg-curl', 3, range(10, 15, 9, 90)),
          b('pec-deck', 2, range(10, 15, 9, 90)),
          b('reverse-pec-deck', 3, range(12, 20, 9, 90)),
          b('cable-curl', 2, range(10, 15, 9, 60)),
        ]),
      ]
    },
  },
  {
    id: 'gym-machines-upper-lower',
    sport: 'gym',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      const topSetThenBackOff = [
        [6, 8],
        [8, 8],
        [10, 8],
      ] as const
      return [
        d(days.upperA, [
          b('machine-chest-press', 3, pyramid(topSetThenBackOff, 150, [notes.rampUp, notes.backOff].join(' '))),
          b('lat-pulldown', 3, range(8, 12, 8, 150)),
          b('incline-machine-press', 3, range(8, 12, 8, 120)),
          b('machine-row', 3, range(8, 12, 8, 150)),
          b('machine-lateral-raise', 3, range(12, 20, 9, 90)),
          b('triceps-pushdown', 2, range(10, 15, 9, 90)),
          b('machine-biceps-curl', 2, range(10, 15, 9, 90)),
        ]),
        d(days.lowerA, [
          b('leg-press', 4, range(8, 12, 8, 180, notes.rampUp)),
          b('seated-leg-curl', 3, range(10, 15, 9, 90)),
          b('leg-extension', 3, range(10, 15, 9, 90)),
          b('hip-adduction-machine', 2, range(12, 15, 8, 90)),
          b('standing-calf-raise', 3, range(10, 15, 9, 90, notes.pauseInStretch)),
          b('ab-crunch-machine', 2, range(10, 15, 8, 60)),
        ]),
        d(days.upperB, [
          b('machine-shoulder-press', 3, range(8, 12, 8, 120, notes.rampUp)),
          b('machine-high-row', 3, range(8, 12, 8, 120)),
          b('pec-deck', 3, range(10, 15, 9, 90)),
          b('reverse-pec-deck', 3, range(12, 20, 9, 90)),
          b('cable-lateral-raise', 3, range(12, 20, 9, 60, notes.oneArmBehind)),
          b('overhead-triceps-extension', 2, range(10, 15, 9, 90)),
          b('cable-curl', 2, range(10, 15, 9, 60)),
        ]),
        d(days.lowerB, [
          b('hack-squat', 3, range(8, 12, 8, 180, notes.rampUp)),
          b('hip-thrust-machine', 3, range(8, 12, 8, 120)),
          b('lying-leg-curl', 3, range(10, 15, 9, 90)),
          b('leg-extension', 2, range(10, 15, 9, 90)),
          b('hip-abduction-machine', 2, range(12, 15, 8, 60)),
          b('seated-calf-raise', 3, range(10, 15, 9, 90, notes.pauseInStretch)),
          b('cable-crunch', 2, range(10, 15, 8, 60)),
        ]),
      ]
    },
  },
  {
    id: 'gym-machines-full-body-2x',
    sport: 'gym',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      return [
        d(days.fullBodyA, [
          b('leg-press', 3, range(8, 12, 8, 180, notes.rampUp)),
          b('machine-chest-press', 3, range(6, 10, 8, 150)),
          b('lat-pulldown', 3, range(8, 12, 8, 150)),
          b('seated-leg-curl', 3, range(10, 15, 9, 90)),
          b('machine-lateral-raise', 3, range(12, 20, 9, 90)),
          b('triceps-pushdown', 2, range(10, 15, 9, 90)),
          b('ab-crunch-machine', 2, range(10, 15, 8, 60)),
        ]),
        d(days.fullBodyB, [
          b('hack-squat', 3, range(8, 12, 8, 180, notes.rampUp)),
          b('machine-row', 3, range(8, 12, 8, 150)),
          b('incline-machine-press', 3, range(8, 12, 8, 120)),
          b('lying-leg-curl', 2, range(10, 15, 9, 90)),
          b('reverse-pec-deck', 2, range(12, 20, 9, 90)),
          b('machine-biceps-curl', 2, range(10, 15, 9, 90)),
          b('standing-calf-raise', 3, range(10, 15, 9, 90, notes.pauseInStretch)),
        ]),
      ]
    },
  },
  { id: 'beginner-full-body', sport: 'gym', plan: beginnerFullBody },
  { id: 'five-three-one', sport: 'gym', plan: fiveThreeOne },
  {
    id: 'swim-endurance',
    sport: 'swim',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      return [
        d(days.technique, [
          b('swim-freestyle', 1, { distance: 300, notes: notes.warmUp }),
          b('drill-catch-up', 4, { distance: 50, rest: 20 }),
          b('drill-single-arm', 4, { distance: 50, rest: 20 }),
          b('swim-kick', 4, { distance: 50, rest: 20 }),
          b('swim-backstroke', 1, { distance: 200, notes: notes.coolDown }),
        ]),
        d(days.endurance, [
          b('swim-freestyle', 1, { distance: 400, notes: notes.warmUp }),
          b('swim-freestyle', 8, { distance: 100, interval: 120, intensity: rpe(6) }),
          b('swim-pull', 4, { distance: 100, rest: 20 }),
          b('swim-freestyle', 1, { distance: 200, notes: notes.coolDown }),
        ]),
        d(days.speed, [
          b('swim-freestyle', 1, { distance: 300, notes: notes.warmUp }),
          b('drill-fingertip-drag', 4, { distance: 25, rest: 20 }),
          b('swim-50-free', 8, { intensity: rpe(9), rest: 60 }),
          b('swim-backstroke', 1, { distance: 200, notes: notes.coolDown }),
        ]),
      ]
    },
  },
  { id: 'swim-1500', sport: 'swim', plan: swim1500 },
  {
    id: 'running-10k',
    sport: 'running',
    build: (b, d, names) => {
      const { days } = messagesFor(names).presets
      const { notes } = currentMessages().presets
      return [
        d(days.easy, [
          b('run-easy', 1, { distance: 6000, notes: notes.conversational }),
          b('run-strides', 4, { distance: 100, rest: 60 }),
        ]),
        d(days.intervals, [
          b('run-easy', 1, { distance: 2000, notes: notes.warmUp }),
          b('run-400', 8, { intensity: rpe(8.5), rest: 90 }),
          b('run-easy', 1, { distance: 1500, notes: notes.coolDown }),
        ]),
        d(days.tempo, [
          b('run-easy', 1, { distance: 2000, notes: notes.warmUp }),
          b('run-tempo', 1, { distance: 5000, intensity: rpe(7.5) }),
          b('run-easy', 1, { distance: 1500, notes: notes.coolDown }),
        ]),
        d(days.long, [b('run-long', 1, { distance: 12_000, notes: notes.conversational })]),
      ]
    },
  },
  { id: 'sprinter-100', sport: 'running', plan: sprinter100 },
]

/** The weeks of a preset program, its sessions named in `names`: the week of a set of sessions has no name. */
export function presetWeeks(
  p: PresetProgram,
  b: AddBlock,
  d: (name: string, sport: PresetSport, blocks: Block[]) => Day,
  names: ExerciseLanguage,
): { name?: string; days: Day[] }[] {
  return 'plan' in p ? p.plan(b, d, names) : [{ days: p.build(b, (name, blocks) => d(name, p.sport, blocks), names) }]
}

/** The id of a preset program once added: what stays the same when its definition changes in the code. */
export const presetProgramId = (templateId: string): string => `preset-program-${templateId}`

const POSITION: ReadonlyMap<string, number> = new Map(PRESET_PROGRAMS.map((p, i) => [presetProgramId(p.id), i]))

/** For lists of programs: the last changed first; those added together from the presets in the order of the presets. */
export const latestFirst = (a: Pick<Program, 'id' | 'updatedAt'>, b: Pick<Program, 'id' | 'updatedAt'>): number =>
  b.updatedAt.localeCompare(a.updatedAt) || (POSITION.get(a.id) ?? 0) - (POSITION.get(b.id) ?? 0)

/** Every program of these sports. */
export const programsOf = (sports: readonly PresetSport[]): PresetId[] =>
  PRESET_PROGRAMS.filter((p) => sports.includes(p.sport)).map((p) => p.id)

/** What the athlete picks from the presets. */
export interface PresetChoice {
  /** The sports to add every exercise of. */
  sports: readonly PresetSport[]
  /** The programs to add, each with the exercises it uses. */
  programs: readonly PresetId[]
}

export interface PresetOptions extends Partial<PresetChoice> {
  /** Exercises to add one by one. */
  only?: readonly PresetSlug[]
  library: { exercises: readonly Exercise[]; disciplines: readonly Discipline[] }
  exerciseLanguage: ExerciseLanguage
  now?: Date
}

export interface PresetData {
  disciplines: Discipline[]
  exercises: Exercise[]
  programs: Program[]
  /** The id of each exercise asked for, and of each sport's discipline: the athlete's own, or the one added. */
  exerciseIds: ReadonlyMap<PresetSlug, string>
  disciplineIds: Readonly<Record<PresetSport, string>>
}

const DEMO_TWINS: ReadonlyMap<string, string> = new Map(Object.entries(PRESET_TWINS))

const namesOf = (read: (m: Messages) => string) => new Set(LOCALES.map((l) => normalizeName(read(messagesFor(l)))))

/** The exercise of the library that is this preset: added from the presets or the demo, or of its name. */
function ownExercise(slug: PresetSlug, library: readonly Exercise[]): Exercise | undefined {
  const id = `preset-${slug}`
  const names = namesOf((m) => m.presets.exercises[slug])
  return (
    library.find((x) => x.id === id) ??
    library.find((x) => DEMO_TWINS.get(x.id) === slug || names.has(normalizeName(x.name)))
  )
}

/**
 * What adding these presets brings: nothing but what was picked, the exercises the programs use and the sports of all
 * that. An exercise or discipline the athlete already has under any language's name (or from the demo) is used as it
 * is, by the programs too, and nothing is added twice.
 */
export function buildPreset({
  sports = [],
  programs: picked = [],
  only = [],
  library,
  exerciseLanguage,
  now = new Date(),
}: PresetOptions): PresetData {
  const mine = {} as Record<PresetSport, Discipline | undefined>
  const disciplineOf = {} as Record<PresetSport, string>
  for (const sport of PRESET_SPORTS) {
    const id = `preset-${sport}`
    const names = namesOf((m) => m.presets.disciplines[sport])
    mine[sport] =
      library.disciplines.find((d) => d.id === id) ?? library.disciplines.find((d) => names.has(normalizeName(d.name)))
    disciplineOf[sport] = mine[sport]?.id ?? id
  }
  const usedSports = new Set<PresetSport>(sports)

  // Each exercise as it is asked for, whatever asks for it: the library, a program or a pick.
  const idOf = new Map<PresetSlug, string>()
  const added = new Map<PresetSlug, Exercise>()
  const use = (slug: PresetSlug): string => {
    const known = idOf.get(slug)
    if (known) return known
    const own = ownExercise(slug, library.exercises)
    const id = own?.id ?? `preset-${slug}`
    idOf.set(slug, id)
    const preset = own ? undefined : PRESET_EXERCISES.find((e) => e.slug === slug)
    if (preset) {
      usedSports.add(preset.sport)
      added.set(slug, toExercise(preset, id, disciplineOf[preset.sport], exerciseLanguage))
    }
    return id
  }
  for (const e of PRESET_EXERCISES) if (sports.includes(e.sport)) use(e.slug)
  for (const slug of only) use(slug)

  const at = now.toISOString()
  const programs = PRESET_PROGRAMS.filter((p) => picked.includes(p.id)).map((p): Program => {
    const id = presetProgramId(p.id)
    const built = presetWeeks(
      p,
      (slug, sets, spec = {}) => ({ id: '', exerciseId: use(slug), sets, ...spec }),
      (name, sport, blocks) => {
        usedSports.add(sport)
        return { id: '', name, disciplineId: disciplineOf[sport], blocks }
      },
      exerciseLanguage,
    )
    // Ids follow the position in the program, so building it again (from newer code) gives the same ids and a
    // stored copy can be refreshed in place.
    const weeks = built.map((week, i): Week => {
      const weekId = `${id}-w${i}`
      return {
        id: weekId,
        ...(week.name === undefined ? {} : { name: week.name }),
        days: week.days.map((day, j) => {
          const dayId = `${weekId}-d${j}`
          return { ...day, id: dayId, blocks: day.blocks.map((b, k) => ({ ...b, id: `${dayId}-b${k}` })) }
        }),
      }
    })
    const { name } = messagesFor(exerciseLanguage).presets.programs[p.id]
    const { goal } = currentMessages().presets.programs[p.id]
    return {
      id,
      name,
      goal,
      ...('plan' in p ? {} : { layout: 'sessions' as const }),
      weeks,
      source: 'template',
      templateId: p.id,
      createdAt: at,
      updatedAt: at,
    }
  })
  return {
    disciplines: PRESET_SPORTS.filter((s) => usedSports.has(s) && !mine[s]).map((s) => ({
      id: disciplineOf[s],
      name: messagesFor(exerciseLanguage).presets.disciplines[s],
      color: PRESET_COLORS[s],
    })),
    // In the order of the catalog, whatever asked for them.
    exercises: PRESET_EXERCISES.flatMap((e) => added.get(e.slug) ?? []),
    programs,
    exerciseIds: idOf,
    disciplineIds: disciplineOf,
  }
}

/** Whether a program the older demo brought is as it came: one changed since is the athlete's own. */
export const isUntouchedDemo = (p: Pick<Program, 'id' | 'createdAt' | 'updatedAt'>): boolean =>
  p.id.startsWith('demo-') && p.updatedAt === p.createdAt

/** What of the presets the library already has: whole sports, and programs (the older demo's count, left as they came). */
export function presetsHad(library: {
  exercises: readonly Exercise[]
  programs: readonly Pick<Program, 'id' | 'createdAt' | 'updatedAt'>[]
}): {
  sports: Set<PresetSport>
  programs: Set<PresetId>
} {
  const missing = new Set(PRESET_EXERCISES.filter((e) => !ownExercise(e.slug, library.exercises)).map((e) => e.sport))
  const ids = new Set(library.programs.filter((p) => !p.id.startsWith('demo-') || isUntouchedDemo(p)).map((p) => p.id))
  return {
    sports: new Set(PRESET_SPORTS.filter((s) => !missing.has(s))),
    programs: new Set(
      PRESET_PROGRAMS.filter((p) => ids.has(presetProgramId(p.id)) || ids.has(`demo-program-${p.id}`)).map((p) => p.id),
    ),
  }
}

function toExercise(e: PresetExercise, id: string, disciplineId: string, language: ExerciseLanguage): Exercise {
  const { slug: _slug, sport: _sport, ...spec } = e
  return { id, name: messagesFor(language).presets.exercises[e.slug], disciplineId, ...spec }
}
