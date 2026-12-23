import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import type { ExercisesDraft } from '../core/ai/exercises.ts'
import {
  closeDraft,
  type HeldDraft,
  type HeldDrafts,
  restoreDrafts,
  resumeDraft,
  startDraft,
  writeDraft,
} from '../core/model/drafts.ts'
import { newId } from '../core/model/ids.ts'
import { Day, Discipline, Exercise, Program, Week } from '../core/model/schemas.ts'
import { forgetKept, keep, readKept, restoreKept } from './kept.ts'

/**
 * A program not saved yet: from a template, from AI, from a past session, or new. It lives until saved or discarded,
 * across reloads too.
 */
export interface ProgramDraft extends HeldDraft {
  newExercises: Exercise[]
  newDisciplines: Discipline[]
  notes: string[]
  origin: 'new' | 'template' | 'ai' | 'adjust' | 'session' | 'customize'
}

/** Unsaved edits of saved programs, by id. Each holds the `updatedAt` of the version it was made on. */
type ProgramEdits = Readonly<Record<string, Program>>

interface Drafts {
  /** The draft being written. */
  draft: ProgramDraft | null
  /** The others, kept aside when another one was started. */
  aside: readonly ProgramDraft[]
  /** Starts a draft, the one being written being kept aside; null when that one was saved or discarded. */
  setDraft(d: Omit<ProgramDraft, 'key'> | null): void
  /** Goes back to a draft kept aside. */
  resume(key: string): void
  edits: ProgramEdits
  /** Keeps a program as it is being edited: in the draft, or as the unsaved edits of a saved one. */
  keepProgram(program: Program, saved: boolean): void
  dropEdits(programId: string): void
  /** Forgets every draft and all that was typed and not saved. Returns how to have it back. */
  forget(): () => void
  /** Exercises the coach proposed, picked and edited before they reach the library. */
  exercises: ExercisesDraft | null
  setExercises(d: ExercisesDraft | null): void
  /** A description the coach wrote for an exercise, read and edited in its form before it is saved. */
  description: ExerciseDescriptionDraft | null
  setDescription(d: ExerciseDescriptionDraft | null): void
}

export interface ExerciseDescriptionDraft {
  exerciseId: string
  text: string
}

// A program being written may have a name emptied for a moment, or a duplicated week's name too long, which a saved
// one cannot.
const Unsaved = Program.extend({
  name: z.string(),
  weeks: z.array(Week.extend({ name: z.string().optional(), days: z.array(Day.extend({ name: z.string() })) })).min(1),
})
const KeptDraft = z
  .object({
    // Absent from a draft kept when there was only one at a time.
    key: z.string().optional(),
    program: Unsaved,
    untouched: z.boolean().optional(),
    newExercises: z.array(Exercise),
    newDisciplines: z.array(Discipline),
    notes: z.array(z.string()),
    origin: z.enum(['new', 'template', 'ai', 'adjust', 'session', 'customize']),
  })
  .transform((d) => ({ ...d, key: d.key ?? d.program.id }))
const KeptEdits = z.record(z.string(), Unsaved)

/** Reads what was kept, or `fallback` when there is nothing, or nothing this version can read. */
function kept<T>(name: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    const read = schema.safeParse(JSON.parse(readKept(name) ?? 'null'))
    return read.success ? read.data : fallback
  } catch {
    return fallback
  }
}

const DraftContext = createContext<Drafts>({
  draft: null,
  aside: [],
  setDraft: () => {},
  resume: () => {},
  edits: {},
  keepProgram: () => {},
  dropEdits: () => {},
  forget: () => () => {},
  exercises: null,
  setExercises: () => {},
  description: null,
  setDescription: () => {},
})

export function useDraft(): Drafts {
  return useContext(DraftContext)
}

export function DraftProvider({ children }: { children: ReactNode }) {
  const [held, setHeld] = useState<HeldDrafts<ProgramDraft>>(() => ({
    current: kept<ProgramDraft | null>('draft', KeptDraft.nullable(), null),
    aside: kept<ProgramDraft[]>('drafts', z.array(KeptDraft), []),
  }))
  const { current: draft, aside } = held
  const [edits, setEdits] = useState<ProgramEdits>(() => kept('edits', KeptEdits, {}))
  const [exercises, setExercises] = useState<ExercisesDraft | null>(null)
  const [description, setDescription] = useState<ExerciseDescriptionDraft | null>(null)
  useEffect(() => keep('draft', draft && JSON.stringify(draft)), [draft])
  useEffect(() => keep('drafts', aside.length > 0 ? JSON.stringify(aside) : null), [aside])
  useEffect(() => keep('edits', Object.keys(edits).length > 0 ? JSON.stringify(edits) : null), [edits])
  const setDraft = useCallback((d: Omit<ProgramDraft, 'key'> | null) => {
    setHeld((h) => (d ? startDraft(h, { ...d, key: newId() }) : closeDraft(h)))
  }, [])
  const resume = useCallback((key: string) => setHeld((h) => resumeDraft(h, key)), [])
  const keepProgram = useCallback((program: Program, saved: boolean) => {
    if (saved) setEdits((all) => ({ ...all, [program.id]: program }))
    else setHeld((h) => writeDraft(h, program))
  }, [])
  const dropEdits = useCallback((programId: string) => {
    setEdits(({ [programId]: _dropped, ...rest }) => rest)
  }, [])
  const forget = useCallback(() => {
    setHeld({ current: null, aside: [] })
    setEdits({})
    setExercises(null)
    setDescription(null)
    const texts = forgetKept()
    return () => {
      setHeld((h) => restoreDrafts(h, held))
      setEdits((now) => ({ ...edits, ...now }))
      setExercises((now) => now ?? exercises)
      setDescription((now) => now ?? description)
      restoreKept(texts)
    }
  }, [held, edits, exercises, description])
  const value = useMemo(
    () => ({
      draft,
      aside,
      setDraft,
      resume,
      edits,
      keepProgram,
      dropEdits,
      forget,
      exercises,
      setExercises,
      description,
      setDescription,
    }),
    [draft, aside, setDraft, resume, edits, keepProgram, dropEdits, forget, exercises, description],
  )
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>
}
