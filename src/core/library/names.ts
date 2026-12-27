import { DEMO_EXERCISE_IDS } from '../demo/catalog.ts'
import { LOCALES, type Messages, messagesFor } from '../i18n/index.ts'
import type { Discipline, Exercise, ExerciseLanguage, Program, Session } from '../model/schemas.ts'
import { PRESET_EXERCISES, PRESET_SPORTS, type PresetSlug } from '../presets/catalog.ts'
import { PRESET_PROGRAMS, type PresetId, presetProgramId, presetWeeks } from '../presets/presets.ts'
import { normalizeName } from './exercises.ts'

type Read = (m: Messages) => string

let reads: ReadonlyMap<string, Read> | undefined
/** How the name of each exercise that comes with the app (the demo's and the presets') is read, by its stable id. */
function readsById(): ReadonlyMap<string, Read> {
  reads ??= new Map<string, Read>([
    ...[...DEMO_EXERCISE_IDS].map(
      (id) => [id, (m: Messages) => m.demo.exercises[id as keyof Messages['demo']['exercises']]] as const,
    ),
    ...PRESET_EXERCISES.map((e) => [`preset-${e.slug}`, (m: Messages) => m.presets.exercises[e.slug]] as const),
  ])
  return reads
}

/**
 * The exercises as the athlete reads them: those that come with the app are named in the language chosen for exercise
 * names, whatever the language they were added in. One the athlete renamed or made keeps its name. For display: what
 * is stored is not rewritten, so two devices never rename each other's.
 */
export function nameExercises(all: readonly Exercise[], language: ExerciseLanguage): Exercise[] {
  return all.map((e) => {
    const read = readsById().get(e.id)
    if (!read) return e
    const name = read(messagesFor(language))
    if (e.name === name) return e
    const stored = normalizeName(e.name)
    return LOCALES.some((l) => normalizeName(read(messagesFor(l))) === stored) ? { ...e, name } : e
  })
}

const inAnyLanguage = (stored: string, read: Read) =>
  LOCALES.some((l) => normalizeName(read(messagesFor(l))) === normalizeName(stored))

const DISCIPLINE_NAMES: ReadonlyMap<string, Read> = new Map<string, Read>([
  ...PRESET_SPORTS.map((s) => [`preset-${s}`, (m: Messages) => m.presets.disciplines[s]] as const),
  ...(['gym', 'swim', 'track'] as const).map((s) => [`demo-${s}`, (m: Messages) => m.demo.disciplines[s]] as const),
])

/** Every name a discipline goes by: in each language when it comes with the app and the athlete did not rename it. */
export function disciplineNames(d: Pick<Discipline, 'id' | 'name'>): string[] {
  const read = DISCIPLINE_NAMES.get(d.id)
  return read && inAnyLanguage(d.name, read) ? [d.name, ...LOCALES.map((l) => read(messagesFor(l)))] : [d.name]
}

/** A discipline by its id or by one of its names: the coach and a person may use another language's. */
export function findDiscipline(all: readonly Discipline[], idOrName: string): Discipline | undefined {
  const key = normalizeName(idOrName)
  return (
    all.find((d) => d.id === idOrName || normalizeName(d.name) === key) ??
    all.find((d) => disciplineNames(d).some((n) => normalizeName(n) === key))
  )
}

/** The disciplines that come with the app, named like its exercises. */
export function nameDisciplines(all: readonly Discipline[], language: ExerciseLanguage): Discipline[] {
  return all.map((d) => {
    const read = DISCIPLINE_NAMES.get(d.id)
    if (!read || !inAnyLanguage(d.name, read)) return d
    const name = read(messagesFor(language))
    return d.name === name ? d : { ...d, name }
  })
}

interface PresetSummary {
  /** The names of its sessions, in order, in each language. */
  names: Readonly<Record<ExerciseLanguage, readonly string[]>>
  exercises: ReadonlySet<PresetSlug>
}
let summaries: ReadonlyMap<PresetId, PresetSummary> | undefined
function summaryOf(id: PresetId): PresetSummary | undefined {
  summaries ??= new Map(
    PRESET_PROGRAMS.map((p) => {
      const exercises = new Set<PresetSlug>()
      const read = (language: ExerciseLanguage) =>
        presetWeeks(
          p,
          (slug) => {
            exercises.add(slug)
            return { id: '', exerciseId: '', sets: 1 }
          },
          (name) => ({ id: '', name, blocks: [] }),
          language,
        ).flatMap((w) => w.days.map((d) => d.name))
      return [p.id, { names: { en: read('en'), fr: read('fr'), de: read('de') }, exercises }]
    }),
  )
  return summaries.get(id)
}

/**
 * The preset a program is, or is a copy of: a copy still has the same sessions under the names of one language, and
 * a good part of its exercises (what a program written by hand under those names would not have).
 */
function presetOf(p: Pick<Program, 'id' | 'weeks'>): PresetId | undefined {
  const preset = PRESET_PROGRAMS.find((x) => presetProgramId(x.id) === p.id)
  if (preset) return preset.id
  const names = p.weeks.flatMap((w) => w.days.map((d) => d.name))
  if (names.length === 0) return undefined
  const used = new Set(p.weeks.flatMap((w) => w.days.flatMap((d) => d.blocks.map((b) => b.exerciseId))))
  return PRESET_PROGRAMS.find((x) => {
    const summary = summaryOf(x.id)
    if (!summary) return false
    const kept = [...summary.exercises].filter((slug) => used.has(`preset-${slug}`)).length
    return (
      kept * 3 >= summary.exercises.size &&
      LOCALES.some((l) => {
        const all = summary.names[l]
        return all.length === names.length && all.every((n, i) => n === names[i])
      })
    )
  })?.id
}

/** `name` in `language` when it is the name of a session of this preset, in whatever language it was written. */
function sessionName(preset: PresetId, name: string, language: ExerciseLanguage): string {
  const all = summaryOf(preset)?.names
  if (!all || all[language].includes(name)) return name
  for (const l of LOCALES) {
    const at = all[l].indexOf(name)
    if (at !== -1) return all[language][at] ?? name
  }
  return name
}

/**
 * The programs that come with the app, and the sessions of the copies made of them, named like its exercises. A
 * program the athlete wrote, or a copy whose sessions they renamed or changed the number of, keeps its names.
 */
export function namePrograms(all: readonly Program[], language: ExerciseLanguage): Program[] {
  return all.map((p) => {
    const preset = presetOf(p)
    if (!preset) return p
    const read: Read = (m) => m.presets.programs[preset].name
    const name = inAnyLanguage(p.name, read) ? read(messagesFor(language)) : p.name
    let changed = name !== p.name
    const weeks = p.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) => {
        const day = sessionName(preset, d.name, language)
        if (day === d.name) return d
        changed = true
        return { ...d, name: day }
      }),
    }))
    return changed ? { ...p, name, weeks } : p
  })
}

/** What follows the session's name in the title of one from a program that progresses: the name of its week. */
const isWeek = (rest: string): boolean =>
  LOCALES.some((l) => {
    const { core, presets } = messagesFor(l)
    const { week, test, ...named } = presets.plans.weeks
    const n = Number(/\d+/.exec(rest)?.[0] ?? 0)
    return [core.week(n), week(n), test(n), ...Object.values(named)].includes(rest)
  })

/** The demo's sessions, by the name of their sport in their ids. */
const DEMO_TITLES: readonly (readonly [string, Read])[] = [
  ['demo-session-gym-', (m) => m.presets.plans.days.fullBodyA],
  ['demo-session-swim-', (m) => m.presets.plans.days.aerobicBase],
  ['demo-session-track-', (m) => m.presets.plans.days.maxVelocity],
]

/** The sessions logged from those programs, whose title starts with the name of the planned one, and the demo's. */
export function nameSessions(
  all: readonly Session[],
  programs: readonly Program[],
  language: ExerciseLanguage,
): Session[] {
  const presets = new Map<string, PresetId>(PRESET_PROGRAMS.map((p) => [presetProgramId(p.id), p.id]))
  for (const p of programs) {
    const preset = presetOf(p)
    if (preset) presets.set(p.id, preset)
  }
  return all.map((s) => {
    const demo = DEMO_TITLES.find(([id]) => s.id.startsWith(id))?.[1]
    if (demo) {
      const title = demo(messagesFor(language))
      return s.title === title || !inAnyLanguage(s.title, demo) ? s : { ...s, title }
    }
    const preset = s.programRef && presets.get(s.programRef.programId)
    if (!preset) return s
    // `Name`, or `Name · Week 2` in a program that progresses.
    const end = s.title.indexOf(' · ')
    const name = end === -1 ? s.title : s.title.slice(0, end)
    if (end !== -1 && !isWeek(s.title.slice(end + 3))) return s
    const shown = sessionName(preset, name, language)
    return shown === name ? s : { ...s, title: `${shown}${s.title.slice(name.length)}` }
  })
}
