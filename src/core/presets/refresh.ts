import { cloneWeek } from '../model/program.ts'
import type { Discipline, Exercise, ExerciseLanguage, Program, Session } from '../model/schemas.ts'
import type { PresetSport } from './catalog.ts'
import { buildPreset, PRESET_PROGRAMS, presetProgramId } from './presets.ts'

/**
 * A preset program as added from the presets: it follows the code (rebuilt on load) and is read-only; the athlete
 * customizes a copy of it instead. The demo's programs (`demo-*`) are template programs too, but not presets.
 */
export const isPresetProgram = (p: Pick<Program, 'id' | 'source'>): boolean =>
  p.source === 'template' && p.id.startsWith(presetProgramId(''))

/** Equal as stored data: a key absent and a key set to undefined are the same. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)])
  for (const k of keys) if (!same(ra[k], rb[k])) return false
  return true
}

export interface PresetRefresh {
  /** Preset programs whose stored copy differs from the code: put as they are (their `updatedAt` set on write). */
  programs: Program[]
  /** Sessions of those programs whose `programRef` (and planned block ids) follow the programs' new ids. */
  sessions: Session[]
}

/**
 * What brings the stored preset programs up to the code. Each stored preset program found in `fresh` takes its content
 * (name, goal, weeks…) and keeps what is the athlete's: its creation date, its resets and its last change date (a
 * program the same as the code is not returned). A preset program not stored (never added, or deleted) is not added.
 *
 * Programs added before preset ids were stable have random week, day and block ids: they are matched by position to
 * the stable ones once, and the sessions logged on those days follow.
 */
export function refreshPresetPrograms(
  stored: { programs: readonly Program[]; sessions: readonly Session[] },
  fresh: readonly Program[],
): PresetRefresh {
  const programs: Program[] = []
  const dayIds = new Map<string, Map<string, string>>()
  const blockIds = new Map<string, Map<string, string>>()
  for (const p of stored.programs) {
    if (!isPresetProgram(p)) continue
    const f = fresh.find((x) => x.id === p.id)
    if (!f) continue
    const { resets: _none, ...content } = f
    const next: Program = {
      ...content,
      ...(p.resets ? { resets: p.resets } : {}),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }
    if (same(next, p)) continue
    programs.push(next)

    // Ids that are not of the stable form were random: matched by position, once.
    const stable = (id: string) => id.startsWith(`${p.id}-`)
    const days = new Map<string, string>()
    const blocks = new Map<string, string>()
    for (const [i, w] of p.weeks.entries())
      for (const [j, d] of w.days.entries()) {
        const to = f.weeks[i]?.days[j]
        if (!to) continue
        if (!stable(d.id) && d.id !== to.id) days.set(d.id, to.id)
        for (const [k, b] of d.blocks.entries()) {
          const toBlock = to.blocks[k]
          if (toBlock && !stable(b.id) && b.id !== toBlock.id) blocks.set(b.id, toBlock.id)
        }
      }
    if (days.size > 0) dayIds.set(p.id, days)
    if (blocks.size > 0) blockIds.set(p.id, blocks)
  }

  const sessions: Session[] = []
  for (const s of stored.sessions) {
    const ref = s.programRef
    if (!ref) continue
    const days = dayIds.get(ref.programId)
    const blocks = blockIds.get(ref.programId)
    const dayId = ref.dayId !== undefined ? days?.get(ref.dayId) : undefined
    const entries = s.entries.map((e) => {
      const id = e.planned && blocks?.get(e.planned.id)
      return id && e.planned ? { ...e, planned: { ...e.planned, id } } : e
    })
    const moved = entries.some((e, i) => e !== s.entries[i])
    if (dayId === undefined && !moved) continue
    sessions.push({ ...s, programRef: dayId === undefined ? ref : { ...ref, dayId }, entries })
  }
  return { programs, sessions }
}

export interface PresetLibraryRefresh extends PresetRefresh {
  /** Exercises and disciplines the refreshed programs use that the library lacks: added, never changed. */
  exercises: Exercise[]
  disciplines: Discipline[]
}

/**
 * Rebuilds the stored preset programs from the code: what to write so the athlete's copies match it. Writing the
 * result and calling this again returns nothing to write. Text other than exercise names follows the interface
 * language at the time of the call.
 */
export function refreshPresets(
  stored: {
    programs: readonly Program[]
    sessions: readonly Session[]
    exercises: readonly Exercise[]
    disciplines: readonly Discipline[]
  },
  exerciseLanguage: ExerciseLanguage,
): PresetLibraryRefresh {
  const ids = new Set(stored.programs.filter(isPresetProgram).map((p) => p.id))
  const sports = [
    ...new Set(PRESET_PROGRAMS.filter((p) => ids.has(presetProgramId(p.id))).map((p): PresetSport => p.sport)),
  ]
  if (sports.length === 0) return { programs: [], sessions: [], exercises: [], disciplines: [] }
  const preset = buildPreset({ sports, withPrograms: true, library: stored, exerciseLanguage })
  const fresh = preset.programs.filter((p) => ids.has(p.id))
  const { programs, sessions } = refreshPresetPrograms(stored, fresh)

  // Only what the preset programs use: the rest of a sport's library is the athlete's to add or leave.
  const used = new Set(
    fresh.flatMap((p) => p.weeks.flatMap((w) => w.days.flatMap((d) => d.blocks.map((b) => b.exerciseId)))),
  )
  const exercises = preset.exercises.filter((e) => used.has(e.id))
  const usedDisciplines = new Set([
    ...fresh.flatMap((p) => p.weeks.flatMap((w) => w.days.flatMap((d) => (d.disciplineId ? [d.disciplineId] : [])))),
    ...exercises.flatMap((e) => (e.disciplineId ? [e.disciplineId] : [])),
  ])
  const disciplines = preset.disciplines.filter((d) => usedDisciplines.has(d.id))
  return { programs, sessions, exercises, disciplines }
}

/**
 * The athlete's own copy of a program, to change as they like: a new id and fresh week, day and block ids, made by
 * hand, so it no longer follows a preset. Its progress starts from nothing.
 */
export function customizeProgram(p: Program, id: string, name: string, now: Date = new Date()): Program {
  const { templateId: _template, resets: _resets, ...rest } = p
  const at = now.toISOString()
  return {
    ...rest,
    id,
    name: name.slice(0, 80),
    weeks: p.weeks.map(cloneWeek),
    source: 'manual',
    createdAt: at,
    updatedAt: at,
  }
}

/**
 * The program a proposed change is made on: a program of their own as it is, a preset program as a customized copy
 * (named `copyName`), since a preset is never changed in place.
 */
export function programToChange(
  p: Program,
  id: string,
  copyName: string,
  now: Date = new Date(),
): { program: Program; customized: boolean } {
  return isPresetProgram(p)
    ? { program: customizeProgram(p, id, copyName, now), customized: true }
    : { program: p, customized: false }
}
