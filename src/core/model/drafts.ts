import type { Program } from './schemas.ts'

/** A program not saved yet, as far as holding several of them goes. */
export interface HeldDraft {
  /** Its own, whatever its program: two drafts can be changes to one saved program. */
  key: string
  program: Program
  /** True for a blank program nothing was written in yet: it can go without a word. */
  untouched?: boolean | undefined
}

/** The drafts of the device: the one being written, and those set aside when another was started, latest first. */
export interface HeldDrafts<T extends HeldDraft> {
  current: T | null
  aside: readonly T[]
}

const setAside = <T extends HeldDraft>({ current, aside }: HeldDrafts<T>): readonly T[] =>
  current && !current.untouched ? [current, ...aside] : aside

/** Another draft becomes the one being written; the one that was is kept aside, unless nothing was written in it. */
export function startDraft<T extends HeldDraft>(held: HeldDrafts<T>, next: T): HeldDrafts<T> {
  return { current: next, aside: setAside(held) }
}

/** Back to a draft kept aside, which changes places with the one being written. */
export function resumeDraft<T extends HeldDraft>(held: HeldDrafts<T>, key: string): HeldDrafts<T> {
  const next = held.aside.find((d) => d.key === key)
  if (!next) return held
  return { current: next, aside: setAside(held).filter((d) => d !== next) }
}

/** The draft being written was saved or discarded; the others stay. */
export function closeDraft<T extends HeldDraft>(held: HeldDrafts<T>): HeldDrafts<T> {
  return { current: null, aside: held.aside }
}

/** The program of the draft being written, as it is now. Another program's is not written over it. */
export function writeDraft<T extends HeldDraft>(held: HeldDrafts<T>, program: Program): HeldDrafts<T> {
  const { current } = held
  if (!current || current.program.id !== program.id || current.program === program) return held
  return { ...held, current: { ...current, program, untouched: undefined } }
}

/** Drafts forgotten and wanted back, with the ones started since: what is being written now stays in hand. */
export function restoreDrafts<T extends HeldDraft>(now: HeldDrafts<T>, forgotten: HeldDrafts<T>): HeldDrafts<T> {
  const back = now.current ? setAside(forgotten) : forgotten.aside
  return { current: now.current ?? forgotten.current, aside: [...now.aside, ...back] }
}
