import type { CloudBase } from '../../core/sync/cloud.ts'

/**
 * What this device remembers of its last cloud sync, file by file: when, and each program's version then. A device-only
 * note (never exported, never synced); without it a sync still works, and the newest version of a program wins.
 */
export interface CloudNote {
  at: string
  base: CloudBase
}

const KEY = 'cadence.cloudSync'

const readAll = () => JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, CloudNote | undefined>

/** `id`: the file's `targetId`. */
export function readCloudNote(id: string): CloudNote | undefined {
  try {
    const note = readAll()[id]
    return typeof note?.at === 'string' && note.base && typeof note.base === 'object' ? note : undefined
  } catch {
    return undefined
  }
}

export function writeCloudNote(id: string, note: CloudNote): void {
  let all: Record<string, CloudNote | undefined> = {}
  try {
    all = readAll()
  } catch {
    // Not ours to read: written anew.
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: note }))
  } catch {
    // Storage refused: only the date shown, and copies of programs changed on both sides, are lost.
  }
}
