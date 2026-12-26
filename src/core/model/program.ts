import { currentMessages } from '../i18n/index.ts'
import type { ExerciseIndex } from '../library/exercises.ts'
import { isAssisted } from '../library/search.ts'
import type { LastPerformance } from '../stats/metrics.ts'
import { addDays } from './dates.ts'
import { newId } from './ids.ts'
import type {
  Block,
  Day,
  Discipline,
  Entry,
  Exercise,
  Intensity,
  Program,
  ProgramRef,
  Session,
  SetLog,
} from './schemas.ts'
import { type DistanceUnit, formatDistance, formatTime, formatWeight, type WeightUnit } from './units.ts'

/**
 * Undoes the removal or the swap of one exercise of a session: it takes its place again, or goes back to `index`. The
 * other exercises stay as they are now, with the sets ticked since.
 */
export function restoreEntry(entries: readonly Entry[], entry: Entry, index: number): Entry[] {
  if (entries.some((e) => e.id === entry.id)) return entries.map((e) => (e.id === entry.id ? entry : e))
  return [...entries.slice(0, index), entry, ...entries.slice(index)]
}

export interface UnitPrefs {
  weightUnit: WeightUnit
  distanceUnit: DistanceUnit
}

export function formatIntensity(i: Intensity, units: UnitPrefs): string {
  switch (i.kind) {
    case 'kg':
      return formatWeight(i.value, units.weightUnit)
    case 'pct1rm':
      return `${i.value}%`
    case 'rpe':
      return `RPE ${i.value}`
    case 'pace':
      return formatTime(i.value)
    case 'pctmax':
      return currentMessages().core.pctMax(String(i.value))
  }
}

/** What set `i` of a block asks for: its own reps and intensity where it has them, else the block's. */
export function setTargetAt(block: Block, i: number): Pick<Block, 'reps' | 'intensity'> {
  const own = block.perSet?.[i] ?? block.perSet?.[block.perSet.length - 1]
  const reps = own?.reps ?? block.reps
  const intensity =
    block.intensity && own?.value !== undefined ? { kind: block.intensity.kind, value: own.value } : block.intensity
  return { ...(reps !== undefined ? { reps } : {}), ...(intensity ? { intensity } : {}) }
}

/** Sets that differ, as a coach writes them: "1×15 @60%, 1×10 @70%, 2×6 @85%". */
function describePerSet(block: Block, units: UnitPrefs, detail: boolean): string {
  const groups: { line: string; n: number }[] = []
  for (let i = 0; i < block.sets; i++) {
    const { reps, intensity } = setTargetAt(block, i)
    const line = `${reps ?? '–'}${detail && intensity ? ` @${formatIntensity(intensity, units)}` : ''}`
    const previous = groups[groups.length - 1]
    if (previous?.line === line) previous.n++
    else groups.push({ line, n: 1 })
  }
  return groups.map((g) => `${g.n}×${g.line}`).join(', ')
}

/**
 * The block as a coach writes it: "5×5 @80%", "8×50 m @1:50", "6×60 m @95% max · rest 3:00".
 * Normal mode leaves out intensity, rest and tempo (`detail` false).
 */
export function describeBlock(block: Block, exercise: Exercise | undefined, units: UnitPrefs, detail = true): string {
  const fixed = exercise?.distance
  const varied = Boolean(block.perSet?.length) && block.distance === undefined && fixed === undefined
  let volume: string
  if (block.distance !== undefined || fixed !== undefined) {
    volume = `${block.sets}×${formatDistance(block.distance ?? fixed ?? 0, units.distanceUnit)}`
  } else if (varied) volume = describePerSet(block, units, detail)
  else if (block.reps !== undefined) volume = `${block.sets}×${block.reps}`
  else if (block.duration !== undefined) volume = `${block.sets}×${formatTime(block.duration, false)}`
  else volume = currentMessages().core.reps(block.sets)
  if (block.sets === 1 && (block.distance !== undefined || fixed !== undefined))
    volume = formatDistance(block.distance ?? fixed ?? 0, units.distanceUnit)
  const parts = [volume]
  if (block.interval !== undefined) parts[0] += ` @${formatTime(block.interval, false)}`
  if (detail && block.intensity && !varied)
    parts[0] +=
      block.interval !== undefined
        ? ` · ${formatIntensity(block.intensity, units)}`
        : ` @${formatIntensity(block.intensity, units)}`
  if (detail && block.rest !== undefined && block.rest > 0)
    parts.push(currentMessages().core.rest(formatTime(block.rest, false)))
  if (detail && block.tempo) parts.push(currentMessages().core.tempo(block.tempo))
  return parts.join(' · ')
}

/** A set of sessions done in any order and repeated, rather than a plan of weeks. */
export function isSessionSet(program: Program): boolean {
  return program.layout === 'sessions'
}

export function dayAt(program: Program, ref: Pick<ProgramRef, 'week' | 'day'>): Day | undefined {
  return program.weeks[ref.week]?.days[ref.day]
}

export function totalDays(program: Program): number {
  return program.weeks.reduce((n, w) => n + w.days.length, 0)
}

/**
 * Where a session's day is in the program as it is now: found by its id, so a day deleted on another device does not
 * shift the others. Undefined when that day is gone. Sessions from before version 8 have no id and read by position.
 */
export function locate(program: Program, ref: ProgramRef): Pick<ProgramRef, 'week' | 'day'> | undefined {
  if (ref.dayId === undefined) return { week: ref.week, day: ref.day }
  for (const [week, w] of program.weeks.entries()) {
    const day = w.days.findIndex((d) => d.id === ref.dayId)
    if (day >= 0) return { week, day }
  }
  return undefined
}

/** A session's reference with its day where it is now; undefined when the program or the day is gone. */
export function currentRef(programs: readonly Program[], ref: ProgramRef | undefined): ProgramRef | undefined {
  const program = ref && programs.find((p) => p.id === ref.programId)
  const at = program && ref && locate(program, ref)
  return at && ref && { ...ref, ...at }
}

/** A reset took this session out of its program's progress; it stays in the history and the stats. */
const wasReset = (program: Program, s: Session) =>
  (program.resets ?? []).some((r) => s.date >= r.from && (s.startedAt ?? s.date) < r.at)

/** The program from its start again: everything done so far no longer counts for it. */
export function restartProgram(program: Program, now: Date = new Date()): Program {
  return { ...program, resets: [{ from: '', at: now.toISOString() }] }
}

const order = (r: Pick<ProgramRef, 'week' | 'day'>, program: Program) => {
  let n = 0
  for (let w = 0; w < r.week; w++) n += program.weeks[w]?.days.length ?? 0
  return n + r.day
}

/**
 * The program's next day: the one after the furthest day already completed, so a missed weekday never
 * leaves the athlete behind. Undefined once every day is done.
 */
export function nextDay(program: Program, sessions: readonly Session[]): ProgramRef | undefined {
  if (isSessionSet(program)) {
    // A set of sessions never ends: the one after the latest done, round again after the last.
    const count = program.weeks[0]?.days.length ?? 0
    if (count === 0) return undefined
    let latest: Session | undefined
    let latestDay = -1
    for (const s of sessions) {
      if (s.status !== 'done' || s.programRef?.programId !== program.id || wasReset(program, s)) continue
      const at = locate(program, s.programRef)
      if (!at) continue
      if (
        !latest ||
        s.date > latest.date ||
        (s.date === latest.date && (s.startedAt ?? '') > (latest.startedAt ?? ''))
      ) {
        latest = s
        latestDay = at.day
      }
    }
    return { programId: program.id, week: 0, day: (latestDay + 1) % count }
  }
  let furthest = -1
  for (const s of sessions) {
    if (s.status !== 'done' || s.programRef?.programId !== program.id || wasReset(program, s)) continue
    const at = locate(program, s.programRef)
    if (at) furthest = Math.max(furthest, order(at, program))
  }
  let n = 0
  for (let w = 0; w < program.weeks.length; w++) {
    const days = program.weeks[w]?.days.length ?? 0
    for (let d = 0; d < days; d++, n++) if (n > furthest) return { programId: program.id, week: w, day: d }
  }
  return undefined
}

/** Days done so far: up to the next one for a plan of weeks, every session logged for a set of sessions. */
export function completedDays(program: Program, sessions: readonly Session[]): number {
  if (isSessionSet(program))
    return sessions.filter(
      (s) => s.status === 'done' && s.programRef?.programId === program.id && !wasReset(program, s),
    ).length
  const next = nextDay(program, sessions)
  return next ? order(next, program) : totalDays(program)
}

/**
 * The days to pick from when starting a session of this program out of turn: every session of a set, or the days of
 * the current week of a plan (its last week once it is finished).
 */
export function choosableDays(program: Program, sessions: readonly Session[], weekStart?: string): ProgramRef[] {
  // A plan under way offers the week of its todo while some of it is left, so what is started ticks the todo.
  const todo = weekStart !== undefined ? weekTodo(program, sessions, weekStart) : undefined
  const week = isSessionSet(program)
    ? 0
    : todo && todo.week !== undefined && todo.left > 0
      ? todo.week
      : (nextDay(program, sessions)?.week ?? program.weeks.length - 1)
  return (program.weeks[week]?.days ?? [])
    .map((d, day) => ({ d, ref: { programId: program.id, week, day } }))
    .filter(({ d }) => d.blocks.length > 0)
    .map(({ ref }) => ref)
}

/** Weight to load for a planned block: the absolute load, or a share of the estimated 1RM rounded to 2.5 kg. */
export function suggestedWeight(block: Block, e1rm: number | undefined): number | undefined {
  const i = block.intensity
  if (!i) return undefined
  if (i.kind === 'kg') return i.value
  if (i.kind === 'pct1rm' && e1rm !== undefined) return Math.round((e1rm * i.value) / 100 / 2.5) * 2.5
  return undefined
}

/**
 * Whether a set's weight is carried from one time to the next: the load lifted, or the counterweight of an assisted
 * machine (not a load, but what the athlete sets the machine to).
 */
export function carriesLoad(exercise: Exercise | undefined): boolean {
  return exercise !== undefined && (exercise.metric === 'weight_reps' || isAssisted(exercise))
}

/** The load lifted last time on the set of this rank, else on its last set. */
function loadAt(last: LastPerformance | undefined, i: number): number | undefined {
  return (last?.sets[i] ?? last?.sets[last.sets.length - 1])?.weight
}

/** An effort on the scale sets are logged on, 1 to 10. */
export const clampRpe = (v: number): number => Math.min(10, Math.max(1, v))

/** Which of the blocks of one exercise in a day this is, when there are several. */
export interface Turn {
  index: number
  of: number
}

/** The turn of each of these exercises, in order; none for one that comes up once. */
export function turnsOf(exerciseIds: readonly string[]): (Turn | undefined)[] {
  const seen = new Map<string, number>()
  return exerciseIds.map((id) => {
    const of = exerciseIds.filter((x) => x === id).length
    const index = seen.get(id) ?? 0
    seen.set(id, index + 1)
    return of > 1 ? { index, of } : undefined
  })
}

/**
 * The empty sets of an entry, pre-filled so logging is mostly confirming. An exercise counted in reps (with or without
 * a load) done before comes back as it was last time: as many sets as then, each with its reps and the load (or an
 * assisted machine's counterweight) really used, the plan filling what a set left out and keeping its RPE. With no
 * history, and for times and distances (results to beat, not settings to reuse), the plan's sets: its reps and times,
 * and its load. The plan itself stays on the entry, as the reference to read beside last time.
 *
 * `turn`: the day plans this exercise in several blocks, and this is one of them (heavy sets, then lighter ones). Last
 * time as a whole says nothing of one block, so the plan leads: its sets and reps, and its load when it gives one, else
 * the load of the same turn last time (of the last set, when the day was laid out otherwise then).
 */
export function plannedSets(
  block: Block,
  exercise: Exercise | undefined,
  e1rm: number | undefined,
  last?: LastPerformance,
  turn?: Turn,
): SetLog[] {
  const distance = block.distance ?? exercise?.distance
  const counted = exercise?.metric === 'weight_reps' || exercise?.metric === 'reps'
  const before = counted && !turn && last && last.sets.length > 0 ? last.sets : undefined
  const sameTurn = counted && turn && last?.turns?.length === turn.of ? last.turns[turn.index] : undefined
  return Array.from({ length: before?.length ?? block.sets }, (_, i) => {
    const s: SetLog = { done: false }
    const target = setTargetAt(block, i)
    const planned = suggestedWeight(target.intensity ? { ...block, intensity: target.intensity } : block, e1rm)
    // A plan could once be saved with an RPE of 12, which a set cannot hold: a backup of it would not be read back.
    const rpe = target.intensity?.kind === 'rpe' ? clampRpe(target.intensity.value) : undefined
    const reps = before?.[i]?.reps ?? target.reps ?? sameTurn?.[i]?.reps
    const carried = carriesLoad(exercise)
    const weight =
      (carried ? before?.[i]?.weight : undefined) ??
      planned ??
      (carried && turn ? (sameTurn?.[i] ?? sameTurn?.at(-1) ?? last?.sets.at(-1))?.weight : undefined)
    if (reps !== undefined) s.reps = reps
    if (weight !== undefined) s.weight = weight
    if (block.duration !== undefined) s.time = block.duration
    if (distance !== undefined && exercise?.metric === 'distance_time') s.distance = distance
    if (rpe !== undefined) s.rpe = rpe
    return s
  })
}

export function emptySet(exercise: Exercise | undefined, previous?: SetLog): SetLog {
  if (previous) return { ...previous, done: false }
  const s: SetLog = { done: false }
  if (exercise?.distance !== undefined) s.distance = exercise.distance
  return s
}

/**
 * The sets of an exercise added by hand: as many as last time, with their load (or an assisted machine's counterweight)
 * and reps, none ticked. A time or a distance is a result to beat, not a setting to reuse: those start empty.
 */
export function setsFromLast(exercise: Exercise | undefined, last: LastPerformance | undefined): SetLog[] {
  const metric = exercise?.metric
  if (!last || (metric !== 'weight_reps' && metric !== 'reps')) return [emptySet(exercise)]
  const load = carriesLoad(exercise)
  return last.sets.map((set) => ({
    done: false,
    ...(load && set.weight !== undefined ? { weight: set.weight } : {}),
    ...(set.reps !== undefined ? { reps: set.reps } : {}),
  }))
}

/**
 * Sets as one short line: "3×8 · 60 kg", "2×8 · 60 kg, 1×6 · 62.5 kg", "3×8 · 20 kg assist", "4×1:05",
 * "2×100 m 1:50".
 */
export function describeSets(sets: readonly SetLog[], exercise: Exercise | undefined, units: UnitPrefs): string {
  const metric = exercise?.metric ?? 'weight_reps'
  const assisted = exercise !== undefined && isAssisted(exercise)
  const text = (s: SetLog) => {
    const time = s.time !== undefined ? formatTime(s.time) : ''
    if (metric === 'time') return time || '–'
    if (metric === 'distance_time') {
      const open = exercise?.distance === undefined && s.distance !== undefined
      return [open ? formatDistance(s.distance ?? 0, units.distanceUnit) : '', time].filter(Boolean).join(' ') || '–'
    }
    return String(s.reps ?? '–')
  }
  const load = (s: SetLog) => {
    if (s.weight === undefined) return ''
    if (metric === 'weight_reps') return ` · ${formatWeight(s.weight, units.weightUnit)}`
    return assisted ? ` · ${currentMessages().log.assistLoad(formatWeight(s.weight, units.weightUnit))}` : ''
  }
  const groups: { line: string; n: number }[] = []
  for (const s of sets) {
    const line = `${text(s)}${load(s)}`
    const previous = groups[groups.length - 1]
    if (previous?.line === line) previous.n++
    else groups.push({ line, n: 1 })
  }
  const counted = metric === 'weight_reps' || metric === 'reps'
  return groups.map((g) => (counted || g.n > 1 ? `${g.n}×${g.line}` : g.line)).join(', ')
}

/** A block without its load: kilos written for one exercise mean nothing on another. */
function withoutLoad(block: Block): Block {
  if (block.intensity?.kind !== 'kg') return block
  const { intensity: _load, perSet, ...rest } = block
  // Only the loads go: reps that differ set by set still hold on the other exercise.
  const reps = perSet?.flatMap((t) => (t.reps !== undefined ? [{ reps: t.reps }] : [])) ?? []
  return reps.length > 0 ? { ...rest, perSet: reps } : rest
}

/**
 * An entry moved to another exercise. Measured the same way, its plan and the sets ticked stay (a wrong exercise
 * being corrected), the others take the load last lifted on the new one. Measured differently, nothing carries over.
 */
export function swapEntryExercise(
  entry: Entry,
  from: Exercise | undefined,
  to: Exercise,
  last: LastPerformance | undefined,
): Entry {
  if (from?.metric !== to.metric) {
    const { planned: _plan, ...rest } = entry
    const fresh = setsFromLast(to, last)
    return {
      ...rest,
      exerciseId: to.id,
      sets: entry.sets.map((_, i) => fresh[i] ?? emptySet(to, fresh[fresh.length - 1])),
    }
  }
  return {
    ...entry,
    exerciseId: to.id,
    ...(entry.planned ? { planned: { ...withoutLoad(entry.planned), exerciseId: to.id } } : {}),
    sets: entry.sets.map((set, i) => {
      if (set.done) return set
      const { weight: _old, distance: oldDistance, ...rest } = set
      const load = carriesLoad(to) ? loadAt(last, i) : undefined
      const distance = to.distance ?? (from.distance === undefined ? oldDistance : undefined)
      return {
        ...rest,
        ...(load !== undefined ? { weight: load } : {}),
        ...(distance !== undefined ? { distance } : {}),
      }
    }),
  }
}

/** The program with one block of the session's day on another exercise; undefined when that block is gone. */
export function replaceBlockExercise(
  program: Program,
  ref: ProgramRef,
  blockId: string,
  exerciseId: string,
): Program | undefined {
  const at = locate(program, ref)
  const day = at && dayAt(program, at)
  if (!at || !day?.blocks.some((b) => b.id === blockId)) return undefined
  return {
    ...program,
    weeks: program.weeks.map((w, i) =>
      i !== at.week
        ? w
        : {
            ...w,
            days: w.days.map((d, j) =>
              j !== at.day
                ? d
                : {
                    ...d,
                    blocks: d.blocks.map((b) => (b.id === blockId ? { ...withoutLoad(b), exerciseId } : b)),
                  },
            ),
          },
    ),
  }
}

/** A block planned in case there is time: offered beside the session, not part of it until added. */
export const isOptional = (block: Block): boolean => block.optional === true

/** The blocks a session of this day starts with: every block but the optional ones. */
export function requiredBlocks(day: Day): Block[] {
  return day.blocks.filter((b) => !isOptional(b))
}

/** A planned block as an entry of a session: its plan kept, its sets pre-filled from it and from last time. */
export function entryFromBlock(
  block: Block,
  exercises: ExerciseIndex,
  e1rmOf: (exerciseId: string) => number | undefined,
  lastOf?: (exerciseId: string) => LastPerformance | undefined,
  turn?: Turn,
): Entry {
  return {
    id: newId(),
    exerciseId: block.exerciseId,
    planned: block,
    sets: plannedSets(
      block,
      exercises.get(block.exerciseId),
      e1rmOf(block.exerciseId),
      lastOf?.(block.exerciseId),
      turn,
    ),
  }
}

/** A new active session for a program day, entries pre-filled from the plan and from last time; optional blocks wait. */
export function sessionFromDay(
  program: Program,
  ref: ProgramRef,
  exercises: ExerciseIndex,
  e1rmOf: (exerciseId: string) => number | undefined,
  date: string,
  now: Date = new Date(),
  lastOf?: (exerciseId: string) => LastPerformance | undefined,
): Session {
  const day = dayAt(program, ref)
  const blocks = day ? requiredBlocks(day) : []
  const turns = turnsOf(blocks.map((b) => b.exerciseId))
  const entries: Entry[] = blocks.map((block, i) => entryFromBlock(block, exercises, e1rmOf, lastOf, turns[i]))
  const weekName = program.weeks[ref.week]?.name ?? currentMessages().core.week(ref.week + 1)
  return {
    id: newId(),
    date,
    title: day ? (isSessionSet(program) ? day.name : `${day.name} · ${weekName}`) : program.name,
    ...(day?.disciplineId ? { disciplineId: day.disciplineId } : {}),
    programRef: day ? { ...ref, dayId: day.id } : ref,
    entries,
    status: 'active',
    startedAt: now.toISOString(),
  }
}

/**
 * The optional blocks of a session's program day not in the session yet, in the day's order: what the logging screen
 * offers to add. Nothing of them is stored until one is added; one removed again is offered again.
 */
export function offeredBlocks(session: Session, programs: readonly Program[]): Block[] {
  const ref = currentRef(programs, session.programRef)
  const program = ref && programs.find((p) => p.id === ref.programId)
  const day = program && ref && dayAt(program, ref)
  if (!day) return []
  const planned = new Set(session.entries.flatMap((e) => (e.planned ? [e.planned.id] : [])))
  return day.blocks.filter((b) => isOptional(b) && !planned.has(b.id))
}

/** The session with an optional block added: an entry like any other, after the others. */
export function addOfferedBlock(
  session: Session,
  block: Block,
  exercises: ExerciseIndex,
  e1rmOf: (exerciseId: string) => number | undefined,
  lastOf?: (exerciseId: string) => LastPerformance | undefined,
): Session {
  // The same exercise is in the session already: this is one more turn of it.
  const index = session.entries.filter((e) => e.exerciseId === block.exerciseId).length
  const turn = index > 0 ? { index, of: index + 1 } : undefined
  return { ...session, entries: [...session.entries, entryFromBlock(block, exercises, e1rmOf, lastOf, turn)] }
}

/** A session with no plan: the athlete adds exercises as they go. */
export function freeSession(
  discipline: { id: string; name: string } | undefined,
  date: string,
  now: Date = new Date(),
): Session {
  return {
    id: newId(),
    date,
    title: discipline ? currentMessages().core.disciplineSession(discipline.name) : currentMessages().core.session,
    ...(discipline ? { disciplineId: discipline.id } : {}),
    entries: [],
    status: 'active',
    startedAt: now.toISOString(),
  }
}

/**
 * The latest finished session of a discipline (or of none, for a session with none) strictly before `before`, with
 * exercises in it: what a free session can start from.
 */
export function previousSessionFor(
  sessions: readonly Session[],
  disciplineId: string | undefined,
  before: Pick<Session, 'date' | 'startedAt'>,
): Session | undefined {
  const at = (s: Pick<Session, 'date' | 'startedAt'>) => `${s.date} ${s.startedAt ?? ''}`
  let latest: Session | undefined
  for (const s of sessions) {
    if (s.status !== 'done' || s.disciplineId !== disciplineId || s.entries.length === 0) continue
    if (at(s) >= at(before) || (latest && at(s) <= at(latest))) continue
    latest = s
  }
  return latest
}

/**
 * The exercises of a past session, in its order, as new entries: one per exercise still in the library, each with the
 * sets it had last time (`setsFromLast`), none ticked and with no plan.
 */
export function entriesFromSession(
  previous: Session,
  exercises: ExerciseIndex,
  lastOf: (exerciseId: string) => LastPerformance | undefined,
): Entry[] {
  const seen = new Set<string>()
  const entries: Entry[] = []
  for (const e of previous.entries) {
    const exercise = exercises.get(e.exerciseId)
    if (!exercise || seen.has(e.exerciseId)) continue
    seen.add(e.exerciseId)
    entries.push({ id: newId(), exerciseId: e.exerciseId, sets: setsFromLast(exercise, lastOf(e.exerciseId)) })
  }
  return entries
}

/** The sessions in progress, the latest started first. */
export function activeSessions(sessions: readonly Session[]): Session[] {
  const at = (s: Session) => `${s.date} ${s.startedAt ?? ''}`
  return sessions.filter((s) => s.status === 'active').sort((a, b) => at(b).localeCompare(at(a)))
}

/** Whether both are the same day of the same program. */
export const sameRef = (a: ProgramRef | undefined, b: ProgramRef): boolean =>
  a !== undefined && a.programId === b.programId && a.week === b.week && a.day === b.day

/** The session in progress for this day, wherever the day has moved since it started. */
export const runningSession = (
  sessions: readonly Session[],
  programs: readonly Program[],
  ref: ProgramRef,
): Session | undefined => activeSessions(sessions).find((s) => sameRef(currentRef(programs, s.programRef), ref))

/** The session the coach works on: the one on screen while it is in progress, else the latest started. */
export function sessionInFocus(sessions: readonly Session[], onScreen: string | undefined): Session | undefined {
  const active = activeSessions(sessions)
  return active.find((s) => s.id === onScreen) ?? active[0]
}

/**
 * The session started over: same exercises, nothing ticked, every set back to how it starts now (from the plan and
 * from last time). Exercises replaced or added meanwhile stay.
 */
export function restartSession(
  session: Session,
  exercises: ExerciseIndex,
  e1rmOf: (exerciseId: string) => number | undefined,
  lastOf: (exerciseId: string) => LastPerformance | undefined,
  now: Date = new Date(),
): Session {
  const turns = turnsOf(session.entries.map((e) => e.exerciseId))
  return {
    ...session,
    startedAt: now.toISOString(),
    entries: session.entries.map((entry, i) => {
      const exercise = exercises.get(entry.exerciseId)
      const last = lastOf(entry.exerciseId)
      return {
        ...entry,
        sets: entry.planned
          ? plannedSets(entry.planned, exercise, e1rmOf(entry.exerciseId), last, turns[i])
          : setsFromLast(exercise, last),
      }
    }),
  }
}

/** The disciplines a program trains, in the order its days first use them. */
export function programDisciplines(program: Program): string[] {
  const out: string[] = []
  for (const w of program.weeks)
    for (const d of w.days) if (d.disciplineId && !out.includes(d.disciplineId)) out.push(d.disciplineId)
  return out
}

export interface WeekTodo {
  program: Program
  /** The program week this calendar week works on; undefined for a set of sessions. */
  week: number | undefined
  days: { ref: ProgramRef; day: Day; done: Session | undefined }[]
  /** Days of the list not done yet. */
  left: number
  /** Days of a plan not done yet, to its end; undefined for a set of sessions. */
  programLeft: number | undefined
}

/**
 * What a program asks of this calendar week (from `weekStart`, the first day, for seven days), each day with the
 * session that did it:
 * - a plan: the days of the program week under way, that is the week of the first of its sessions done this calendar
 *   week, or else the week of its next day; a day done earlier counts as done;
 * - a set of sessions: each of its sessions once, done when logged this calendar week.
 * Undefined for a plan finished before this week.
 */
export function weekTodo(program: Program, sessions: readonly Session[], weekStart: string): WeekTodo | undefined {
  const weekEnd = addDays(weekStart, 6)
  // Each session with its day where it is now; one whose day was deleted since ticks nothing.
  const mine = sessions.flatMap((session) => {
    if (session.status !== 'done' || session.programRef?.programId !== program.id || wasReset(program, session))
      return []
    const at = locate(program, session.programRef)
    return at ? [{ session, ...at }] : []
  })
  const thisWeek = mine.filter((x) => x.session.date >= weekStart && x.session.date <= weekEnd)
  const set = isSessionSet(program)
  const week = set
    ? 0
    : thisWeek.length > 0
      ? Math.min(...thisWeek.map((x) => x.week))
      : nextDay(program, sessions)?.week
  if (week === undefined) return undefined
  const plan = program.weeks[week]?.days ?? []
  // Each session done ticks its own day, or, when that one is ticked already, a day of the same name still open: a
  // week with the same session twice (Full body A, B, A) needs it done twice.
  const pool = (set ? thisWeek : mine)
    .filter((x) => x.week === week)
    .sort(
      (a, b) =>
        a.session.date.localeCompare(b.session.date) ||
        (a.session.startedAt ?? '').localeCompare(b.session.startedAt ?? ''),
    )
  const done = new Map<number, Session>()
  const twins: typeof pool = []
  for (const x of pool) {
    if (plan[x.day] && !done.has(x.day)) done.set(x.day, x.session)
    else twins.push(x)
  }
  for (const x of twins) {
    const name = plan[x.day]?.name
    const d = plan.findIndex((day, i) => !done.has(i) && day.name === name)
    if (d >= 0) done.set(d, x.session)
  }
  const days = plan.map((day, d) => ({ ref: { programId: program.id, week, day: d }, day, done: done.get(d) }))
  return {
    program,
    week: set ? undefined : week,
    days,
    left: days.filter((x) => !x.done).length,
    programLeft: set ? undefined : totalDays(program) - completedDays(program, sessions),
  }
}

/** The program with this week's sessions to do again: those done since the first one ticked no longer count. */
export function resetWeek(todo: WeekTodo, now: Date = new Date()): Program {
  const from = todo.days.flatMap((x) => (x.done ? [x.done.date] : [])).sort()[0]
  if (from === undefined) return todo.program
  return { ...todo.program, resets: [...(todo.program.resets ?? []), { from, at: now.toISOString() }] }
}

/**
 * The day to log when the athlete picks `ref` from a program under way: that day, or, when it is done already this
 * week, the first day of the same name still to do (the second Full body A of the week).
 */
export function dayToStart(todo: WeekTodo | undefined, ref: ProgramRef): ProgramRef {
  if (!todo || todo.week !== ref.week) return ref
  const picked = todo.days[ref.day]
  if (!picked?.done) return ref
  return todo.days.find((x) => !x.done && x.day.name === picked.day.name)?.ref ?? ref
}

/**
 * The programs under way, the latest trained first: those with a session logged, minus plans finished before this
 * week. Athletes switch between them during the week; none is "the" current one.
 */
export function programsUnderWay(
  programs: readonly Program[],
  sessions: readonly Session[],
  weekStart: string,
): WeekTodo[] {
  const last = new Map<string, string>()
  for (const s of sessions) {
    const id = s.programRef?.programId
    if (s.status === 'done' && id && s.date > (last.get(id) ?? '')) last.set(id, s.date)
  }
  return programs
    .filter((p) => last.has(p.id))
    .sort((a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? ''))
    .map((p) => weekTodo(p, sessions, weekStart))
    .filter((t): t is WeekTodo => t !== undefined)
}

/** Fresh ids throughout, for a copied week or day. */
export function cloneWeek(week: Program['weeks'][number]): Program['weeks'][number] {
  return {
    ...week,
    id: newId(),
    days: week.days.map((d) => ({ ...d, id: newId(), blocks: d.blocks.map((b) => ({ ...b, id: newId() })) })),
  }
}

const positiveOr = (n: number | undefined) => (n !== undefined && n > 0 ? n : undefined)

/**
 * What an exercise of a past session asks for next time: as many sets as were done, their reps and loads (set by set
 * when they differed), their time or distance. The plan's rest, interval, tempo and notes are kept.
 */
export function blockFromEntry(entry: Entry, exercise: Exercise | undefined): Block {
  const { perSet: _s, reps: _r, intensity: _i, duration: _d, distance: _x, ...plan } = entry.planned ?? {}
  const done = entry.sets.filter((s) => s.done)
  const sets = done.length > 0 ? done : entry.sets
  const block: Block = {
    ...plan,
    id: newId(),
    exerciseId: entry.exerciseId,
    sets: Math.min(50, Math.max(1, sets.length)),
  }
  const first = sets[0]
  if (!first) return entry.planned ? { ...entry.planned, id: newId() } : block
  const metric = exercise?.metric ?? 'weight_reps'
  if (metric === 'weight_reps' || metric === 'reps') {
    const reps = sets.map((s) => positiveOr(s.reps))
    const loads = metric === 'weight_reps' ? sets.map((s) => positiveOr(s.weight)) : []
    const load = loads.find((w) => w !== undefined)
    if (reps[0] !== undefined) block.reps = reps[0]
    if (load !== undefined) block.intensity = { kind: 'kg', value: load }
    if (reps.some((r) => r !== reps[0]) || loads.some((w) => w !== loads[0]))
      block.perSet = sets.slice(0, 50).map((_, i) => ({
        ...(reps[i] !== undefined ? { reps: reps[i] } : {}),
        ...(loads[i] !== undefined ? { value: loads[i] } : {}),
      }))
  }
  if (metric === 'time') {
    const time = positiveOr(first.time)
    if (time !== undefined) block.duration = time
  }
  if (metric === 'distance_time' && exercise?.distance === undefined) {
    const distance = positiveOr(first.distance)
    if (distance !== undefined) block.distance = distance
  }
  return block
}

/**
 * A past session as a set of sessions to repeat: it is the only one, named as it was, its exercises asking for what
 * was done. Exercises since deleted are left out. A draft: nothing is saved until the athlete does.
 */
export function programFromSession(session: Session, exercises: ExerciseIndex, now: Date = new Date()): Program {
  const at = now.toISOString()
  const name = session.title.trim().slice(0, 60) || currentMessages().core.session
  return {
    id: newId(),
    name,
    goal: '',
    layout: 'sessions',
    weeks: [
      {
        id: newId(),
        name: currentMessages().programs.weekN(1),
        days: [
          {
            id: newId(),
            name,
            ...(session.disciplineId ? { disciplineId: session.disciplineId } : {}),
            blocks: session.entries
              .filter((e) => exercises.has(e.exerciseId))
              .map((e) => blockFromEntry(e, exercises.get(e.exerciseId))),
          },
        ],
      },
    ],
    source: 'manual',
    createdAt: at,
    updatedAt: at,
  }
}

/**
 * Sets said aloud, into the session: they fill the exercise's planned sets not done yet, in order (the plan's
 * distance kept when the athlete gave none), then are added after them. An exercise not in the session gets its entry.
 */
export function applyLoggedSets(session: Session, exerciseId: string, sets: readonly SetLog[]): Session {
  const at = session.entries.findLastIndex((e) => e.exerciseId === exerciseId)
  if (at === -1)
    return { ...session, entries: [...session.entries, { id: newId(), exerciseId, sets: sets.map((s) => ({ ...s })) }] }
  const entries = [...session.entries]
  const entry = entries[at]
  if (!entry) return session
  const next = entry.sets.map((s) => ({ ...s }))
  let i = 0
  for (const [k, s] of next.entries()) {
    const said = sets[i]
    if (!said) break
    if (s.done) continue
    next[k] = { ...(s.distance !== undefined ? { distance: s.distance } : {}), ...said, done: true }
    i++
  }
  next.push(...sets.slice(i).map((s) => ({ ...s })))
  entries[at] = { ...entry, sets: next }
  return { ...session, entries }
}

/**
 * The rest between sets of an exercise: the plan's, else the exercise's, else its discipline's, else the settings'
 * (what Settings used to set for everything). 0 means no timer.
 */
export function restFor(
  planned: Block | undefined,
  exercise: Exercise | undefined,
  discipline: Pick<Discipline, 'rest'> | undefined,
  fallback: number,
): number {
  return planned?.rest ?? exercise?.rest ?? discipline?.rest ?? fallback
}
