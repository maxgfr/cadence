import { currentMessages, LOCALES, messagesFor } from '../i18n/index.ts'
import { namePrograms } from '../library/names.ts'
import { cloneWeek } from '../model/program.ts'
import type { Discipline, Exercise, ExerciseLanguage, Program, Session } from '../model/schemas.ts'
import { buildPreset, PRESET_PROGRAMS, presetProgramId } from './presets.ts'

/**
 * A preset program as added from the presets: it follows the code (rebuilt on load) and is read-only; the athlete
 * customizes a copy of it instead. The programs the demo
 * once brought (`demo-*`) are template programs too, but not presets.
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

/** What a program plans, whatever its texts and ids: the exercises of each day, their sets and targets. */
const shapeOf = (p: Program) =>
  p.weeks.map((w) => w.days.map((d) => d.blocks.map(({ id: _id, notes: _notes, ...block }) => block)))

/** Whether this is the preset's name, in any language. */
function isPresetName(name: string, templateId: string | undefined): boolean {
  const preset = PRESET_PROGRAMS.find((x) => x.id === templateId)
  return preset !== undefined && LOCALES.some((l) => messagesFor(l).presets.programs[preset.id].name === name)
}

/**
 * Whether the athlete changed this copy of a preset. Any save dates it; restarting it was one too, so a program with
 * restarts must also plan something else or have another name.
 */
function changedInPlace(p: Program, fresh: Program): boolean {
  if (p.updatedAt === p.createdAt) return false
  return !p.resets || !isPresetName(p.name, fresh.templateId) || !same(shapeOf(p), shapeOf(fresh))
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
 * the stable ones once, and the sessions logged on those days follow. They could then be changed in place too: one
 * that was is kept as a program of the athlete's own, with its sessions and its resets, beside the preset.
 */
export function refreshPresetPrograms(
  stored: { programs: readonly Program[]; sessions: readonly Session[] },
  fresh: readonly Program[],
): PresetRefresh {
  const programs: Program[] = []
  /** The athlete's own copy that takes the sessions of each preset changed in place. */
  const own = new Map<string, string>()
  const dayIds = new Map<string, Map<string, string>>()
  const blockIds = new Map<string, Map<string, string>>()
  for (const p of stored.programs) {
    if (!isPresetProgram(p)) continue
    const f = fresh.find((x) => x.id === p.id)
    if (!f) continue
    const { resets: _none, ...content } = f
    // Ids that are not of the stable form were random: matched by position, once.
    const stable = (id: string) => id.startsWith(`${p.id}-`)
    const before = p.weeks.some((w) => w.days.some((d) => !stable(d.id)))
    if (before && changedInPlace(p, f)) {
      const { templateId: _template, ...rest } = p
      const id = `${p.id}-own`
      const name = isPresetName(p.name, f.templateId)
        ? currentMessages().programs.editor.copyOf(p.name).slice(0, 80)
        : p.name
      own.set(p.id, id)
      programs.push(
        { ...rest, id, name, source: 'manual' },
        { ...content, createdAt: p.createdAt, updatedAt: p.updatedAt },
      )
      continue
    }
    const next: Program = {
      ...content,
      ...(p.resets ? { resets: p.resets } : {}),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }
    // Names are shown in the athlete's language whatever is stored (`library/names.ts`): not written for that alone, or
    // two devices on different languages would each write their own after every sync.
    if (same(namePrograms([next], 'en')[0], namePrograms([p], 'en')[0])) continue
    programs.push(next)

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
    const copy = own.get(ref.programId)
    if (copy !== undefined) {
      sessions.push({ ...s, programRef: { ...ref, programId: copy } })
      continue
    }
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
 * result and calling this again returns nothing to write. Names are in `exerciseLanguage`; goals,
 * weeks and notes follow the interface language at the time of the call.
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
  const picked = PRESET_PROGRAMS.filter((p) => ids.has(presetProgramId(p.id))).map((p) => p.id)
  if (picked.length === 0) return { programs: [], sessions: [], exercises: [], disciplines: [] }
  const fresh = buildPreset({ programs: picked, library: stored, exerciseLanguage })
  const { programs, sessions } = refreshPresetPrograms(stored, fresh.programs)
  return { programs, sessions, exercises: fresh.exercises, disciplines: fresh.disciplines }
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
