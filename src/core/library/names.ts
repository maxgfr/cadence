import { DEMO_EXERCISE_IDS } from '../demo/catalog.ts'
import { LOCALES, type Messages, messagesFor } from '../i18n/index.ts'
import type { Exercise, ExerciseLanguage } from '../model/schemas.ts'
import { PRESET_EXERCISES } from '../presets/catalog.ts'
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
