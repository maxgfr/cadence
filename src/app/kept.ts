import { useState } from 'react'

/*
 * What is being written and not saved yet, kept across a change of screen, a reload and a closed app. localStorage
 * belongs to the origin, which many sites shared at the old address: each name starts with Cadence's, and a refused
 * write only means the text lives in memory.
 */
const PREFIX = 'cadence:kept:'

export function readKept(name: string): string | null {
  try {
    return localStorage.getItem(PREFIX + name)
  } catch {
    return null
  }
}

/** Keeps a text under a name; null forgets it. */
export function keep(name: string, text: string | null): void {
  try {
    if (text === null) localStorage.removeItem(PREFIX + name)
    else localStorage.setItem(PREFIX + name, text)
  } catch {
    // Storage full or blocked: kept in memory only.
  }
}

/** Forgets everything kept (the training data was erased), and returns it by name, for an undo. */
export function forgetKept(): ReadonlyMap<string, string> {
  const forgotten = new Map<string, string>()
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX)) continue
      forgotten.set(key.slice(PREFIX.length), localStorage.getItem(key) ?? '')
      localStorage.removeItem(key)
    }
  } catch {
    // Storage blocked: nothing was kept.
  }
  return forgotten
}

/** Keeps again what was forgotten, except where something was written since. */
export function restoreKept(forgotten: ReadonlyMap<string, string>): void {
  for (const [name, text] of forgotten) if (readKept(name) === null) keep(name, text)
}

/** A text field's state that outlives its screen, until it is back to `initial` (the saved text, or nothing). */
export function useKeptText(name: string, initial = ''): [string, (text: string) => void] {
  const [text, setText] = useState(() => readKept(name) ?? initial)
  return [
    text,
    (next) => {
      setText(next)
      keep(name, next === initial ? null : next)
    },
  ]
}
