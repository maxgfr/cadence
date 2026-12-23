import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import type { ExercisesDraft } from '../core/ai/exercises.ts'
import { Day, Discipline, Exercise, Program, Week } from '../core/model/schemas.ts'
import { forgetKept, keep, readKept } from './kept.ts'

/**
 * A program not saved yet: from a template, from AI, from a past session, or new. It lives until saved or discarded,
 * across reloads too.
 */
export interface ProgramDraft {
  program: Program
  newExercises: Exercise[]
  newDisciplines: Discipline[]
  notes: string[]
  origin: 'new' | 'template' | 'ai' | 'adjust' | 'session' | 'customize'
}

/** Unsaved edits of saved programs, by id. Each holds the `updatedAt` of the version it was made on. */
type ProgramEdits = Readonly<Record<string, Program>>

interface Drafts {
  draft: ProgramDraft | null
  setDraft(d: ProgramDraft | null): void
  edits: ProgramEdits
  /** Keeps a program as it is being edited: in the draft, or as the unsaved edits of a saved one. */
  keepProgram(program: Program, saved: boolean): void
  dropEdits(programId: string): void
  /** Forgets every draft and all that was typed and not saved. */
  forget(): void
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

// A program being written may have a name emptied for a moment, which a saved one cannot.
const Unsaved = Program.extend({
  name: z.string(),
  weeks: z.array(Week.extend({ days: z.array(Day.extend({ name: z.string() })) })).min(1),
})
const KeptDraft = z.object({
  program: Unsaved,
  newExercises: z.array(Exercise),
  newDisciplines: z.array(Discipline),
  notes: z.array(z.string()),
  origin: z.enum(['new', 'template', 'ai', 'adjust', 'session', 'customize']),
})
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
  setDraft: () => {},
  edits: {},
  keepProgram: () => {},
  dropEdits: () => {},
  forget: () => {},
  exercises: null,
  setExercises: () => {},
  description: null,
  setDescription: () => {},
})

export function useDraft(): Drafts {
  return useContext(DraftContext)
}

export function DraftProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<ProgramDraft | null>(() => kept('draft', KeptDraft.nullable(), null))
  const [edits, setEdits] = useState<ProgramEdits>(() => kept('edits', KeptEdits, {}))
  const [exercises, setExercises] = useState<ExercisesDraft | null>(null)
  const [description, setDescription] = useState<ExerciseDescriptionDraft | null>(null)
  useEffect(() => keep('draft', draft && JSON.stringify(draft)), [draft])
  useEffect(() => keep('edits', Object.keys(edits).length > 0 ? JSON.stringify(edits) : null), [edits])
  const keepProgram = useCallback((program: Program, saved: boolean) => {
    if (saved) setEdits((all) => ({ ...all, [program.id]: program }))
    else setDraft((d) => (d && d.program.id === program.id && d.program !== program ? { ...d, program } : d))
  }, [])
  const dropEdits = useCallback((programId: string) => {
    setEdits(({ [programId]: _dropped, ...rest }) => rest)
  }, [])
  const forget = useCallback(() => {
    setDraft(null)
    setEdits({})
    setExercises(null)
    setDescription(null)
    forgetKept()
  }, [])
  const value = useMemo(
    () => ({
      draft,
      setDraft,
      edits,
      keepProgram,
      dropEdits,
      forget,
      exercises,
      setExercises,
      description,
      setDescription,
    }),
    [draft, edits, keepProgram, dropEdits, forget, exercises, description],
  )
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>
}
