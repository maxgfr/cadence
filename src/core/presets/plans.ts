import { currentMessages, messagesFor } from '../i18n/index.ts'
import type { Block, Day, ExerciseLanguage } from '../model/schemas.ts'
import type { PresetSlug, PresetSport } from './catalog.ts'

/**
 * The preset programs that progress week by week to an end. Sessions are named in the athlete's language for names,
 * weeks and notes written in the displayed one, when a program is built.
 */

export type BlockSpec = Omit<Block, 'id' | 'exerciseId' | 'sets'>
export type AddBlock = (slug: PresetSlug, sets: number, spec?: BlockSpec) => Block
export interface PlanWeek {
  name: string
  days: Day[]
}
/** `d` writes a day of a sport: a runner's plan has its gym days. */
export type Plan = (
  b: AddBlock,
  d: (name: string, sport: PresetSport, blocks: Block[]) => Day,
  names: ExerciseLanguage,
) => PlanWeek[]

const week = (name: string, days: Day[]): PlanWeek => ({ name, days })
const pct = (value: number) => ({ kind: 'pct1rm' as const, value })
const rpe = (value: number) => ({ kind: 'rpe' as const, value })
const pctmax = (value: number) => ({ kind: 'pctmax' as const, value })

export const beginnerFullBody: Plan = (b, d, names) => {
  const { days } = messagesFor(names).presets.plans
  const { weeks } = currentMessages().presets.plans
  const effort = [7, 7.5, 8, 8.5]
  return effort.map((e, i) =>
    week(weeks.week(i + 1), [
      d(days.fullBodyA, 'gym', [
        b('back-squat', 3, { reps: 5, intensity: rpe(e), rest: 180 }),
        b('barbell-bench-press', 3, { reps: 5, intensity: rpe(e), rest: 180 }),
        b('barbell-row', 3, { reps: 8, intensity: rpe(e), rest: 120 }),
        b('plank', 3, { duration: 30 + i * 10, rest: 60 }),
      ]),
      d(days.fullBodyB, 'gym', [
        b('deadlift', 2, { reps: 5, intensity: rpe(e), rest: 180 }),
        b('overhead-press', 3, { reps: 5, intensity: rpe(e), rest: 150 }),
        b('lat-pulldown', 3, { reps: 10, intensity: rpe(e), rest: 90 }),
        b('walking-lunge', 3, { reps: 10, rest: 90 }),
      ]),
      d(days.fullBodyA, 'gym', [
        b('back-squat', 3, { reps: 5, intensity: rpe(e), rest: 180 }),
        b('barbell-bench-press', 3, { reps: 5, intensity: rpe(e), rest: 180 }),
        b('dumbbell-row', 3, { reps: 10, intensity: rpe(e), rest: 90 }),
        b('hanging-leg-raise', 3, { reps: 10, rest: 60 }),
      ]),
    ]),
  )
}

/** 5/3/1-style waves on a training max (90% of the 1RM); week 4 deloads. */
export const fiveThreeOne: Plan = (b, d, names) => {
  const { days } = messagesFor(names).presets.plans
  const { weeks, notes } = currentMessages().presets.plans
  const waves: { name: string; deload?: boolean; sets: [number, number][] }[] = [
    {
      name: weeks.fives,
      sets: [
        [65, 5],
        [75, 5],
        [85, 5],
      ],
    },
    {
      name: weeks.threes,
      sets: [
        [70, 3],
        [80, 3],
        [90, 3],
      ],
    },
    {
      name: weeks.fiveThreeOne,
      sets: [
        [75, 5],
        [85, 3],
        [95, 1],
      ],
    },
    {
      name: weeks.deload,
      deload: true,
      sets: [
        [40, 5],
        [50, 5],
        [60, 5],
      ],
    },
  ]
  const main = (slug: PresetSlug, w: (typeof waves)[number]) =>
    w.sets.map(([p, reps], i) =>
      b(slug, 1, {
        reps,
        intensity: pct(Math.round(p * 0.9)),
        rest: 180,
        ...(i === 2 && !w.deload ? { notes: notes.amrap } : {}),
      }),
    )
  return waves.map((w) =>
    week(w.name, [
      d(days.press, 'gym', [
        ...main('overhead-press', w),
        b('overhead-press', 5, { reps: 10, intensity: pct(45), rest: 90 }),
        b('pull-up', 5, { reps: 8, rest: 90 }),
      ]),
      d(days.deadlift, 'gym', [
        ...main('deadlift', w),
        b('deadlift', 5, { reps: 10, intensity: pct(45), rest: 90 }),
        b('hanging-leg-raise', 4, { reps: 12, rest: 60 }),
      ]),
      d(days.bench, 'gym', [
        ...main('barbell-bench-press', w),
        b('barbell-bench-press', 5, { reps: 10, intensity: pct(45), rest: 90 }),
        b('dumbbell-row', 5, { reps: 10, rest: 90 }),
      ]),
      d(days.squat, 'gym', [
        ...main('back-squat', w),
        b('back-squat', 5, { reps: 10, intensity: pct(45), rest: 90 }),
        b('lying-leg-curl', 4, { reps: 12, rest: 60 }),
      ]),
    ]),
  )
}

export const sprinter100: Plan = (b, d, names) => {
  const { days } = messagesFor(names).presets.plans
  const { weeks, notes } = currentMessages().presets.plans
  // Volume rises for three weeks, then drops for a test week.
  const v = [1, 1.25, 1.5, 0.75]
  return v.map((k, i) => {
    const n = (base: number) => Math.max(1, Math.round(base * k))
    const test = i === 3
    return week(test ? weeks.test(i + 1) : weeks.week(i + 1), [
      d(days.acceleration, 'running', [
        b('drill-a-skip', 4, { distance: 20, rest: 60 }),
        b('sprint-block-start', n(4), { reps: 1, intensity: rpe(9), rest: 120 }),
        b('sprint-acceleration', n(4), { distance: 30, intensity: pctmax(95), rest: 180 }),
        b('box-jump', 4, { reps: 3, rest: 90 }),
      ]),
      d(days.strength, 'gym', [
        b('back-squat', 4, { reps: 4, intensity: pct(80), rest: 180 }),
        b('hip-thrust', 3, { reps: 6, intensity: pct(75), rest: 120 }),
        b('nordic-curl', 3, { reps: 5, rest: 120 }),
        b('standing-calf-raise', 3, { reps: 12, rest: 60 }),
      ]),
      d(days.maxVelocity, 'running', [
        b('drill-a-skip', 4, { distance: 20, rest: 60 }),
        b('sprint-flying-30', n(3), { intensity: pctmax(98), rest: 240 }),
        b('run-60', n(2), { intensity: pctmax(95), rest: 300 }),
        b('drill-bounding', 3, { distance: 30, rest: 120 }),
      ]),
      test
        ? d(days.timeTrial, 'running', [
            b('run-60', 2, { intensity: pctmax(90), rest: 300, notes: notes.buildUps }),
            b('run-100', 1, { intensity: pctmax(100), notes: notes.timed100 }),
          ])
        : d(days.speedEndurance, 'running', [
            b('run-200', n(2), { intensity: pctmax(90), rest: 480 }),
            b('run-100', n(2), { intensity: pctmax(92), rest: 360 }),
          ]),
    ])
  })
}

export const swim1500: Plan = (b, d, names) => {
  const { days } = messagesFor(names).presets.plans
  const { weeks, notes } = currentMessages().presets.plans
  const reps = [8, 10, 12, 6]
  return reps.map((r, i) => {
    const test = i === 3
    return week(test ? weeks.test(i + 1) : weeks.week(i + 1), [
      d(days.aerobicBase, 'swim', [
        b('swim-freestyle', 1, { distance: 400, notes: notes.warmUpEasy }),
        b('drill-catch-up', 4, { distance: 50, rest: 20 }),
        b('swim-freestyle', r, { distance: 100, interval: 110, intensity: rpe(6) }),
        b('swim-kick', 4, { distance: 50, rest: 20 }),
        b('swim-backstroke', 1, { distance: 200, notes: notes.coolDown }),
      ]),
      d(days.threshold, 'swim', [
        b('swim-freestyle', 1, { distance: 300, notes: notes.warmUp }),
        b('drill-single-arm', 4, { distance: 50, rest: 20 }),
        b('swim-freestyle', Math.max(4, r - 2), { distance: 200, interval: 210, intensity: rpe(7.5) }),
        b('swim-pull', 4, { distance: 100, rest: 20 }),
        b('swim-freestyle', 1, { distance: 200, notes: notes.coolDown }),
      ]),
      test
        ? d(days.timeTrial1500, 'swim', [
            b('swim-freestyle', 1, { distance: 400, notes: notes.warmUp }),
            b('swim-freestyle', 1, { distance: 1500, intensity: rpe(9), notes: notes.timedEven }),
            b('swim-freestyle', 1, { distance: 200, notes: notes.coolDown }),
          ])
        : d(days.longSwim, 'swim', [
            b('swim-freestyle', 1, { distance: 300, notes: notes.warmUp }),
            b('swim-freestyle', 1, { distance: 800 + i * 200, intensity: rpe(6.5), notes: notes.continuous }),
            b('swim-medley', 4, { distance: 50, rest: 30 }),
          ]),
    ])
  })
}
