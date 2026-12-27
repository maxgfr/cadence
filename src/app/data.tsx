import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { buildDemo, demoRemoval } from '../core/demo/demo.ts'
import { setDisplayLocale } from '../core/i18n/index.ts'
import { type ExerciseIndex, indexExercises, sortedExercises } from '../core/library/exercises.ts'
import { nameDisciplines, nameExercises, namePrograms, nameSessions } from '../core/library/names.ts'
import { presetSlugOf } from '../core/library/search.ts'
import { todayIso } from '../core/model/dates.ts'
import {
  BACKUP_VERSION,
  type Backup,
  type BackupPart,
  type Deleted,
  type Discipline,
  type Exercise,
  type Goal,
  type Note,
  type Program,
  readSettings,
  type Session,
  Settings,
} from '../core/model/schemas.ts'
import type { PresetSlug, PresetSport } from '../core/presets/catalog.ts'
import { buildPreset, type PresetChoice } from '../core/presets/presets.ts'
import { refreshPresets } from '../core/presets/refresh.ts'
import {
  applyImport,
  exportBackup,
  type ImportMode,
  type ImportPlan,
  isWhole,
  partsOf,
  restored,
  undone,
  withUnsaved,
} from '../core/storage/backup.ts'
import { idbStore } from '../core/storage/idb.ts'
import { migrateGoals, migrateV1, nameDays, needsGoalMigration, needsMigration } from '../core/storage/migrate.ts'
import { type CollectionName, type Collections, memoryStore, type Store } from '../core/storage/store.ts'
import { withSavedSince } from '../core/sync/merge.ts'
import { forgetAskedLocale, shownLocale } from './locale.ts'

/** Puts the data back as it was before a change, with what was saved since. */
export type Undo = () => Promise<void>

export interface Data {
  store: Store
  /** False when IndexedDB was unavailable and data lives in memory only (lost on reload). */
  persistent: boolean
  /** True when there is stored data that could not be read: it is left as it is, and nothing is saved over it. */
  unreadable: boolean
  /** Counts writes the browser refused (storage full): those changes live in memory only. */
  saveFailures: number
  settings: Settings
  /** The user's disciplines, in the order created. */
  disciplines: Discipline[]
  disciplineIndex: ReadonlyMap<string, Discipline>
  /** The user's exercises, named in their language for exercises (`nameExercises`) and sorted by name. */
  exercises: Exercise[]
  index: ExerciseIndex
  programs: Program[]
  sessions: Session[]
  goals: Goal[]
  /** Free notes, in no order. */
  notes: Note[]
  /** Today's date, refreshed when the app comes back to the foreground. */
  today: string
  put<C extends CollectionName>(name: C, value: Collections[C]): Promise<void>
  remove(name: CollectionName, id: string): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  replaceAll(backup: Backup): Promise<void>
  /**
   * Everything the athlete has now: what is stored, and what the browser refused to store and only this tab shows.
   * What leaves the device (a backup, a sync) and what an undo puts back is read here, never from the store alone.
   */
  snapshot(): Promise<Backup>
  /** Writes what a sync merged from the snapshot `before`, with what was saved or deleted here since. */
  applySync(merged: Backup, before: Backup): Promise<void>
  /**
   * Imports these parts of a backup: added to the device's data (the newer of each record kept) or in place of those
   * parts only. Returns what it did, and how to undo it.
   */
  importBackup(
    file: Backup,
    parts: readonly BackupPart[],
    mode: ImportMode,
  ): Promise<{ plan: ImportPlan; undo: Undo } | undefined>
  /** Erases the training data, not the settings. Returns how to undo it. */
  erase(): Promise<Undo>
  /** Adds example sessions and goals for these sports, on the exercises they have or the few that are missing. */
  loadDemo(sports: readonly PresetSport[]): Promise<void>
  /** Adds the presets picked, dated so a sync carries them; returns how many records were new. */
  loadPreset(choice: PresetChoice): Promise<{ exercises: number; programs: number }>
  /**
   * Adds one preset exercise picked from a search (with its sport's discipline when missing) and returns it; an
   * exercise they already have under its name is returned instead.
   */
  addPresetExercise(slug: PresetSlug): Promise<Exercise | undefined>
  /** Removes what the demo added, except what the user's own records still use. */
  removeDemo(): Promise<void>
}

const DataContext = createContext<Data | null>(null)

export function useData(): Data {
  const d = useContext(DataContext)
  if (!d) throw new Error('useData outside DataProvider')
  return d
}

interface Loaded {
  store: Store
  persistent: boolean
  unreadable: boolean
  /** True when older data was moved to today's shape and could not be written back: what is stored is still old. */
  unwritten: boolean
  settings: Settings
  disciplines: Discipline[]
  exercises: Exercise[]
  programs: Program[]
  sessions: Session[]
  goals: Goal[]
  notes: Note[]
}

type ListKey = 'disciplines' | 'exercises' | 'programs' | 'sessions' | 'goals' | 'notes'

async function open(): Promise<{ store: Store; persistent: boolean }> {
  try {
    return { store: await idbStore(undefined, undefined, () => location.reload()), persistent: true }
  } catch {
    return { store: memoryStore(), persistent: false }
  }
}

async function load(): Promise<Loaded> {
  const opened = await open()
  try {
    return await loadFrom(opened.store, opened.persistent)
  } catch {
    // Unreadable storage must not leave a blank page: start in memory, as when IndexedDB is missing, and say so.
    return { ...(await loadFrom(memoryStore(), false)), unreadable: opened.persistent }
  }
}

/** Everything stored, as it is. */
async function readAll(store: Store) {
  const [stored, disciplines, exercises, programs, sessions, goals, notes] = await Promise.all([
    store.getSettings(),
    store.all('disciplines'),
    store.all('exercises'),
    store.all('programs'),
    store.all('sessions'),
    store.all('goals'),
    store.all('notes'),
  ])
  return { settings: readSettings(stored), disciplines, exercises, programs, sessions, goals, notes }
}

async function loadFrom(store: Store, persistent: boolean): Promise<Loaded> {
  const { settings, notes, ...stored } = await readAll(store)
  // What is written here (program text, the name of a day) follows the interface language, set before the interface is.
  setDisplayLocale(shownLocale(settings.language))
  let lists = stored
  let unwritten = false
  // Older data is moved to today's shape once: version 1 (fixed disciplines, built-in exercises), then goals of
  // versions 1 to 3 (`e1rm`, `best_time`).
  const v1 = needsMigration(lists)
  if (v1) lists = migrateV1(lists)
  // Days saved without a name get one, or a backup of them could not be read back.
  const programs = nameDays(lists.programs)
  const named = programs.some((p, i) => p !== lists.programs[i])
  if (v1 || named || needsGoalMigration(lists.goals)) {
    lists = { ...lists, programs, goals: migrateGoals(lists.goals) }
    // Migrated in memory either way; a refused write is retried on the next load.
    await store.replaceAll({ ...lists, notes, settings }).catch(() => {
      unwritten = true
    })
  }
  // A preset that cannot be rebuilt must not cost the athlete their data: it stays as stored.
  lists = await refreshStoredPresets(store, lists, settings).catch(() => lists)
  return { store, persistent, unreadable: false, unwritten, settings, ...lists, notes }
}

/**
 * Brings the preset programs up to their definition in the code, once per load: what differs is written. A program
 * keeps its date: nothing was changed by the athlete, so a deletion or a restart made on another device since still
 * wins in a sync (the other device brings its copy up to date itself). The rest is dated like any change, so a sync
 * carries it; the exercises they use and the library lacks are added. A second load writes
 * nothing. Not run after a sync, so two devices on different languages do not rewrite each other's in a loop.
 */
async function refreshStoredPresets<L extends Pick<Loaded, 'disciplines' | 'exercises' | 'programs' | 'sessions'>>(
  store: Store,
  lists: L,
  settings: Settings,
): Promise<L> {
  const changes = refreshPresets(lists, settings.exerciseLanguage)
  const updatedAt = new Date().toISOString()
  const next = { ...lists }
  for (const key of ['disciplines', 'exercises', 'programs', 'sessions'] as const) {
    const changed = (changes[key] as { id: string }[]).map((x) => (key === 'programs' ? x : { ...x, updatedAt }))
    if (changed.length === 0) continue
    // A refused write keeps the change in memory; it is made again on the next load.
    for (const x of changed) await store.put(key, x as never).catch(() => {})
    const byId = new Map(changed.map((x) => [x.id, x]))
    const list = lists[key] as { id: string }[]
    ;(next as Record<string, unknown[]>)[key] = [
      ...list.map((x) => byId.get(x.id) ?? x),
      ...changed.filter((x) => !list.some((y) => y.id === x.id)),
    ]
  }
  return next
}

function useToday(): string {
  const [today, setToday] = useState(() => todayIso())
  useEffect(() => {
    const refresh = () => setToday(todayIso())
    document.addEventListener('visibilitychange', refresh)
    const t = setInterval(refresh, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(t)
    }
  }, [])
  return today
}

export function DataProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [state, setLoadedState] = useState<Loaded | null>(null)
  // Actions read the latest state from here: two actions in a row (load the demo, then save settings) must not
  // overwrite each other with the copy they were created with.
  const current = useRef<Loaded | null>(null)
  const setLoaded = useCallback((next: Loaded | null | ((l: Loaded | null) => Loaded | null)) => {
    const value = typeof next === 'function' ? next(current.current) : next
    current.current = value
    setLoadedState(value)
  }, [])
  const today = useToday()
  const [saveFailures, setSaveFailures] = useState(0)
  /** The app open in another tab: each tells the others when it has saved. */
  const tabs = useRef<BroadcastChannel | null>(null)
  /** Counts the writes begun, so what was read before one is never shown over it. */
  const writes = useRef(0)
  /**
   * How far what is stored is behind this tab: `some` records were refused, or `all` of a replacement was. Refused
   * changes live in this tab's memory only: reading the store again would drop them.
   */
  const behind = useRef<'no' | 'some' | 'all'>('no')
  /** The last change asked for, done or not. */
  const last = useRef<Promise<unknown>>(Promise.resolve())
  /**
   * Makes a change wait for those asked for before it. An import, an erase or an undo reads everything, then writes
   * everything: a record saved in between would be written over.
   */
  const inTurn = useCallback(
    <A extends unknown[], R>(change: (...args: A) => Promise<R>) =>
      (...args: A): Promise<R> => {
        const done = last.current.then(() => change(...args))
        last.current = done.catch(() => {})
        return done
      },
    [],
  )
  /** Deletions the browser refused to remember. */
  const unsavedDeleted = useRef<Deleted[]>([])
  /**
   * Runs one write. The origin's storage can be full (many sites shared it at the old address): a refused write keeps
   * the change in memory and is counted (and reported to the user) instead of thrown. Returns whether it was stored.
   */
  const write = useCallback(async (op: () => Promise<void>): Promise<boolean> => {
    writes.current++
    try {
      await op()
      tabs.current?.postMessage('saved')
      return true
    } catch {
      if (behind.current === 'no') behind.current = 'some'
      setSaveFailures((n) => n + 1)
      return false
    }
  }, [])
  /** Adds many records as one change: each is tried, and however many are refused, it is said once. */
  const writeAll = useCallback(
    (store: Store, key: ListKey, records: readonly { id: string }[]) =>
      records.length === 0
        ? Promise.resolve(true)
        : write(async () => {
            const results = await Promise.allSettled(records.map((x) => store.put(key, x as never)))
            const refused = results.find((r) => r.status === 'rejected')
            if (refused) throw refused.reason
          }),
    [write],
  )
  /** Keeps a record as deleted, so a sync deletes it on the other device too (unless changed there since). */
  const bury = useCallback(
    async (store: Store, d: Deleted) => {
      if (!(await write(() => store.putTombstone(d)))) unsavedDeleted.current = [...unsavedDeleted.current, d]
    },
    [write],
  )

  // Another tab saved: read its changes, or the next edit here would write this tab's older copy over them.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('cadence')
    tabs.current = channel
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(refresh, 50)
    }
    const refresh = async () => {
      const loaded = current.current
      if (!loaded) return soon()
      if (!loaded.persistent || behind.current !== 'no') return
      const before = writes.current
      const stored = await readAll(loaded.store).catch(() => undefined)
      if (tabs.current !== channel) return
      if (writes.current !== before) soon()
      else if (stored) setLoaded((l) => (l ? { ...l, ...stored } : l))
    }
    channel.addEventListener('message', soon)
    return () => {
      clearTimeout(timer)
      channel.close()
      tabs.current = null
    }
  }, [setLoaded])

  useEffect(() => {
    let live = true
    load().then((l) => {
      if (!live) return
      if (l.unwritten) behind.current = 'all'
      setLoaded(l)
    })
    return () => {
      live = false
    }
  }, [setLoaded])

  const put = useCallback(
    async <C extends CollectionName>(name: C, given: Collections[C]) => {
      const loaded = current.current
      if (!loaded) return
      // Every change is dated: a sync keeps the newest of each record.
      const value = { ...given, updatedAt: new Date().toISOString() }
      await write(() => loaded.store.put(name, value))
      setLoaded((l) => {
        if (!l) return l
        const list = l[name as ListKey] as unknown as { id: string }[]
        const i = list.findIndex((x) => x.id === value.id)
        const next = i < 0 ? [...list, value] : list.map((x, j) => (j === i ? value : x))
        return { ...l, [name]: next }
      })
    },
    [setLoaded, write],
  )

  const remove = useCallback(
    async (name: CollectionName, id: string) => {
      const loaded = current.current
      if (!loaded) return
      await write(() => loaded.store.remove(name, id))
      await bury(loaded.store, { collection: name, id, deletedAt: new Date().toISOString() })
      setLoaded((l) =>
        l ? { ...l, [name]: (l[name as ListKey] as unknown as { id: string }[]).filter((x) => x.id !== id) } : l,
      )
    },
    [setLoaded, write, bury],
  )

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      if (patch.language) forgetAskedLocale()
      const choose = () => {
        const loaded = current.current
        if (!loaded) return undefined
        const next = Settings.parse({ ...loaded.settings, ...patch, updatedAt: new Date().toISOString() })
        setLoaded((l) => (l ? { ...l, settings: next } : l))
        return () => loaded.store.putSettings(next)
      }
      // Shown before it is stored: the choice would go back for a moment, and a second one made meanwhile, read from
      // the settings before the first, would undo it.
      choose()
      // Chosen again in its turn: an import before it may have brought other settings.
      await inTurn(async () => {
        const store = choose()
        if (store) await write(store)
      })()
    },
    [setLoaded, write, inTurn],
  )

  /** Returns false, with nothing changed, when what is stored is no longer `expected` (see `Store.replaceAll`). */
  const replaceWhole = useCallback(
    async (backup: Backup, expected?: Backup): Promise<boolean> => {
      const loaded = current.current
      if (!loaded) return true
      const settings = Settings.parse({ ...backup.settings, onboarded: true })
      let asExpected = true
      const stored = await write(async () => {
        asExpected = await loaded.store.replaceAll({ ...backup, settings }, expected)
      })
      if (!asExpected) return false
      // Stored whole, this tab and the store hold the same again; refused, the store holds none of it.
      behind.current = stored ? 'no' : 'all'
      unsavedDeleted.current = stored ? [] : backup.deleted
      setLoaded((l) =>
        l
          ? {
              ...l,
              settings,
              disciplines: backup.disciplines,
              exercises: backup.exercises,
              programs: backup.programs,
              sessions: backup.sessions,
              goals: backup.goals,
              notes: backup.notes,
            }
          : l,
      )
      return true
    },
    [setLoaded, write],
  )
  const replaceAll = useCallback(
    async (backup: Backup) => {
      await replaceWhole(backup)
    },
    [replaceWhole],
  )

  /** Everything the athlete has, from what was just read from the store. */
  const withShown = useCallback((stored: Backup | undefined): Backup => {
    const loaded = current.current
    if (!loaded) throw new Error('snapshot before the data is loaded')
    const shown: Backup = {
      app: 'cadence',
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      settings: loaded.settings,
      disciplines: loaded.disciplines,
      exercises: loaded.exercises,
      programs: loaded.programs,
      sessions: loaded.sessions,
      goals: loaded.goals,
      notes: loaded.notes,
      deleted: unsavedDeleted.current,
    }
    if (!stored) return shown
    if (behind.current === 'all') return { ...shown, deleted: [...stored.deleted, ...shown.deleted] }
    return behind.current === 'some' ? withUnsaved(stored, shown) : stored
  }, [])
  const readStored = useCallback(async () => {
    const loaded = current.current
    return loaded ? exportBackup(loaded.store).catch(() => undefined) : undefined
  }, [])
  const snapshot = useCallback(async (): Promise<Backup> => withShown(await readStored()), [withShown, readStored])

  const applySync = useCallback(
    async (merged: Backup, before: Backup) => {
      // A cloud sync comes by itself, while another tab may be saving: what it saved is read again, never written over.
      for (let i = 0; i < 5; i++) {
        const stored = await readStored()
        if (await replaceWhole(withSavedSince(merged, before, withShown(stored)), stored)) return
      }
      throw new Error('another tab keeps saving')
    },
    [replaceWhole, withShown, readStored],
  )

  /** Puts other data in place of what is here, and returns how to undo it. */
  const change = useCallback(
    async (before: Backup, next: Backup): Promise<Undo> => {
      const after = { ...next, settings: Settings.parse({ ...next.settings, onboarded: true }) }
      await replaceAll(after)
      // Read again then: another tab may have saved in the meantime.
      return inTurn(async () => replaceAll(undone(before, after, await snapshot())))
    },
    [replaceAll, snapshot, inTurn],
  )

  const importBackup = useCallback(
    async (file: Backup, parts: readonly BackupPart[], mode: ImportMode) => {
      if (!current.current) return undefined
      const here = await snapshot()
      const plan = applyImport(here, file, parts, mode)
      // Every part of a whole backup in place of the device's: the file's records as they are. Else the file's records
      // keep their dates, so a sync still keeps the newest of each. Nothing is kept as deleted.
      const next =
        mode === 'replace' && isWhole(parts) && isWhole(partsOf(file))
          ? restored(file)
          : { ...here, ...plan.data, settings: plan.settings ?? here.settings }
      // All at once: an app closed half-way has the device's data or the imported one, never a part of each.
      return { plan, undo: await change(here, next) }
    },
    [change, snapshot],
  )

  const erase = useCallback(async () => {
    const here = await snapshot()
    // Nothing is kept as deleted: a sync brings back what another device has rather than erase it there.
    const nothing = { disciplines: [], exercises: [], programs: [], sessions: [], goals: [], notes: [], deleted: [] }
    return change(here, { ...here, ...nothing })
  }, [change, snapshot])

  /** Adds what the library lacks of these records, as it is written on this device and shown. */
  const addFresh = useCallback(
    async (records: Partial<Record<ListKey, readonly { id: string; updatedAt?: string | undefined }[]>>) => {
      const loaded = current.current
      if (!loaded) return undefined
      const updatedAt = new Date().toISOString()
      const next = { ...loaded }
      const added: Partial<Record<ListKey, number>> = {}
      for (const key of Object.keys(records) as ListKey[]) {
        // Another tab may have saved one since this one last read: what is stored is not written over.
        const stored = records[key]?.length ? await loaded.store.all(key).catch(() => []) : []
        const have = new Set([...loaded[key], ...stored].map((x) => x.id))
        const fresh = (records[key] ?? []).filter((x) => !have.has(x.id)).map((x) => ({ updatedAt, ...x }))
        await writeAll(loaded.store, key, fresh)
        ;(next as Record<ListKey, unknown[]>)[key] = [...loaded[key], ...fresh]
        added[key] = fresh.length
      }
      setLoaded(next)
      return { added, exercises: next.exercises }
    },
    [setLoaded, writeAll],
  )

  const writePreset = useCallback(
    async (choice: PresetChoice & { only?: readonly PresetSlug[] }) => {
      const loaded = current.current
      if (!loaded) return undefined
      const { disciplines, exercises, programs } = buildPreset({
        ...choice,
        library: loaded,
        exerciseLanguage: loaded.settings.exerciseLanguage,
      })
      return addFresh({ disciplines, exercises, programs })
    },
    [addFresh],
  )

  const loadPreset = useCallback(
    async (choice: PresetChoice) => {
      const added = (await writePreset(choice))?.added
      return { exercises: added?.exercises ?? 0, programs: added?.programs ?? 0 }
    },
    [writePreset],
  )

  const loadDemo = useCallback(
    async (sports: readonly PresetSport[]) => {
      const loaded = current.current
      if (!loaded) return
      const { exerciseLanguage } = loaded.settings
      const { disciplines, exercises, sessions, goals } = buildDemo({
        sports,
        today: todayIso(),
        library: loaded,
        exerciseLanguage,
      })
      await addFresh({ disciplines, exercises, sessions, goals })
    },
    [addFresh],
  )

  const addPresetExercise = useCallback(
    async (slug: PresetSlug) => {
      const done = await writePreset({ sports: [], programs: [], only: [slug] })
      return done?.exercises.find((e) => e.id === `preset-${slug}` || presetSlugOf(e) === slug)
    },
    [writePreset],
  )

  const removeDemo = useCallback(async () => {
    const loaded = current.current
    if (!loaded) return
    const gone = demoRemoval(loaded)
    const next = { ...loaded }
    for (const key of ['disciplines', 'exercises', 'programs', 'sessions', 'goals'] as const) {
      const ids = new Set(gone[key])
      const deletedAt = new Date().toISOString()
      for (const id of ids) {
        await write(() => loaded.store.remove(key, id))
        await bury(loaded.store, { collection: key, id, deletedAt })
      }
      ;(next as Record<ListKey, unknown[]>)[key] = (loaded[key] as { id: string }[]).filter((x) => !ids.has(x.id))
    }
    setLoaded(next)
  }, [setLoaded, write, bury])

  // What the app calls: one after the other, whichever screen asks. They call each other above without waiting.
  const actions = useMemo(
    () => ({
      put: inTurn(put),
      remove: inTurn(remove),
      replaceAll: inTurn(replaceAll),
      snapshot: inTurn(snapshot),
      applySync: inTurn(applySync),
      importBackup: inTurn(importBackup),
      erase: inTurn(erase),
      loadDemo: inTurn(loadDemo),
      loadPreset: inTurn(loadPreset),
      addPresetExercise: inTurn(addPresetExercise),
      removeDemo: inTurn(removeDemo),
    }),
    [
      inTurn,
      put,
      remove,
      replaceAll,
      snapshot,
      applySync,
      importBackup,
      erase,
      loadDemo,
      loadPreset,
      addPresetExercise,
      removeDemo,
    ],
  )

  const value = useMemo<Data | null>(() => {
    if (!state) return null
    const { exerciseLanguage } = state.settings
    const exercises = sortedExercises(nameExercises(state.exercises, exerciseLanguage))
    const disciplines = nameDisciplines(state.disciplines, exerciseLanguage)
    return {
      ...state,
      disciplines,
      programs: namePrograms(state.programs, exerciseLanguage),
      sessions: nameSessions(state.sessions, state.programs, exerciseLanguage),
      saveFailures,
      exercises,
      index: indexExercises(exercises),
      disciplineIndex: new Map(disciplines.map((d) => [d.id, d])),
      today,
      ...actions,
      updateSettings,
    }
  }, [state, saveFailures, today, actions, updateSettings])

  if (!value) return <>{fallback}</>
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
