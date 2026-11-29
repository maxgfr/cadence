import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DemoSport } from '../core/demo/catalog.ts'
import { buildDemo, demoRemoval } from '../core/demo/demo.ts'
import { resolveLocale, setDisplayLocale } from '../core/i18n/index.ts'
import { type ExerciseIndex, indexExercises, sortedExercises } from '../core/library/exercises.ts'
import { presetSlugOf } from '../core/library/search.ts'
import { todayIso } from '../core/model/dates.ts'
import {
  BACKUP_VERSION,
  type Backup,
  type BackupPart,
  DEFAULT_SETTINGS,
  type Discipline,
  type Exercise,
  type Goal,
  type Note,
  type Program,
  type Session,
  Settings,
} from '../core/model/schemas.ts'
import { PRESET_EXERCISES, type PresetSlug, type PresetSport } from '../core/presets/catalog.ts'
import { buildPreset } from '../core/presets/presets.ts'
import { refreshPresets } from '../core/presets/refresh.ts'
import { applyImport, type ImportMode, type ImportPlan, isWhole, partsOf } from '../core/storage/backup.ts'
import { idbStore } from '../core/storage/idb.ts'
import { migrateGoals, migrateV1, needsGoalMigration, needsMigration } from '../core/storage/migrate.ts'
import { COLLECTIONS, type CollectionName, type Collections, memoryStore, type Store } from '../core/storage/store.ts'

export interface Data {
  store: Store
  /** False when IndexedDB was unavailable and data lives in memory only (lost on reload). */
  persistent: boolean
  /** Counts writes the browser refused (storage full): those changes live in memory only. */
  saveFailures: number
  settings: Settings
  /** The user's disciplines, in the order created. */
  disciplines: Discipline[]
  disciplineIndex: ReadonlyMap<string, Discipline>
  /** The user's exercises, sorted by name. */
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
   * Imports these parts of a backup: added to the device's data (the newer of each record kept) or in place of those
   * parts only. Returns what was taken from the file.
   */
  importBackup(file: Backup, parts: readonly BackupPart[], mode: ImportMode): Promise<ImportPlan | undefined>
  /** Adds the demo for these sports; what already exists (edited demo records included) is left as it is. */
  loadDemo(sports: readonly DemoSport[], withSessions: boolean): Promise<void>
  /** Adds these sports' presets, dated so a sync carries them; returns how many records were new. */
  loadPreset(sports: readonly PresetSport[], withPrograms: boolean): Promise<{ exercises: number; programs: number }>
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
    return { store: await idbStore(), persistent: true }
  } catch {
    return { store: memoryStore(), persistent: false }
  }
}

async function load(): Promise<Loaded> {
  const opened = await open()
  try {
    return await loadFrom(opened.store, opened.persistent)
  } catch {
    // Unreadable storage must not leave a blank page: start in memory, as when IndexedDB is missing.
    return loadFrom(memoryStore(), false)
  }
}

async function loadFrom(store: Store, persistent: boolean): Promise<Loaded> {
  const [stored, disciplines, exercises, programs, sessions, goals, notes] = await Promise.all([
    store.getSettings(),
    store.all('disciplines'),
    store.all('exercises'),
    store.all('programs'),
    store.all('sessions'),
    store.all('goals'),
    store.all('notes'),
  ])
  const settings = Settings.parse({ ...DEFAULT_SETTINGS, ...stored })
  let lists = { disciplines, exercises, programs, sessions, goals }
  // Data written by version 1 (fixed disciplines, built-in exercises) is moved to today's shape once.
  // Older data is moved to today's shape once: version 1 (fixed disciplines, built-in exercises), then goals of
  // versions 1 to 3 (`e1rm`, `best_time`).
  const v1 = needsMigration(lists)
  if (v1) lists = migrateV1(lists)
  if (v1 || needsGoalMigration(lists.goals)) {
    lists = { ...lists, goals: migrateGoals(lists.goals) }
    // Migrated in memory either way; a refused write is retried on the next load.
    await store.replaceAll({ ...lists, notes, settings }).catch(() => {})
  }
  // A preset that cannot be rebuilt must not cost the athlete their data: it stays as stored.
  lists = await refreshStoredPresets(store, lists, settings).catch(() => lists)
  return { store, persistent, settings, ...lists, notes }
}

/**
 * Brings the preset programs up to their definition in the code, once per load: what differs is written, dated like
 * any change, so a sync carries it; the exercises they use and the library lacks are added. A second load writes
 * nothing. Not run after a sync, so two devices on different languages do not rewrite each other's in a loop.
 */
async function refreshStoredPresets<L extends Pick<Loaded, 'disciplines' | 'exercises' | 'programs' | 'sessions'>>(
  store: Store,
  lists: L,
  settings: Settings,
): Promise<L> {
  // The program text follows the interface language, set here before the interface is.
  setDisplayLocale(resolveLocale(settings.language, typeof navigator === 'undefined' ? [] : navigator.languages))
  const changes = refreshPresets(lists, settings.exerciseLanguage)
  const updatedAt = new Date().toISOString()
  const next = { ...lists }
  for (const key of ['disciplines', 'exercises', 'programs', 'sessions'] as const) {
    const changed = (changes[key] as { id: string }[]).map((x) => ({ ...x, updatedAt }))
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
  /**
   * Runs one write. maxgfr.github.io is a single origin shared by many sites, so its storage can be full: a refused
   * write keeps the change in memory and is counted (and reported to the user) instead of thrown.
   */
  const write = useCallback(async (op: () => Promise<void>) => {
    try {
      await op()
    } catch {
      setSaveFailures((n) => n + 1)
    }
  }, [])

  useEffect(() => {
    let live = true
    load().then((l) => {
      if (live) setLoaded(l)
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
      // Kept as deleted, so a sync deletes it on the other device too (unless changed there since).
      await write(() => loaded.store.putTombstone({ collection: name, id, deletedAt: new Date().toISOString() }))
      setLoaded((l) =>
        l ? { ...l, [name]: (l[name as ListKey] as unknown as { id: string }[]).filter((x) => x.id !== id) } : l,
      )
    },
    [setLoaded, write],
  )

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const loaded = current.current
      if (!loaded) return
      const next = Settings.parse({ ...loaded.settings, ...patch, updatedAt: new Date().toISOString() })
      await write(() => loaded.store.putSettings(next))
      setLoaded((l) => (l ? { ...l, settings: next } : l))
    },
    [setLoaded, write],
  )

  const replaceAll = useCallback(
    async (backup: Backup) => {
      const loaded = current.current
      if (!loaded) return
      const settings = Settings.parse({ ...backup.settings, onboarded: true })
      await write(() => loaded.store.replaceAll({ ...backup, settings }))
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
    },
    [setLoaded, write],
  )

  const importBackup = useCallback(
    async (file: Backup, parts: readonly BackupPart[], mode: ImportMode) => {
      const loaded = current.current
      if (!loaded) return undefined
      const here: Backup = {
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
        deleted: await loaded.store.tombstones().catch(() => []),
      }
      const plan = applyImport(here, file, parts, mode)
      // Every part of a whole backup in place of the device's: the file as it is, what it deleted included.
      if (mode === 'replace' && isWhole(parts) && isWhole(partsOf(file))) {
        await replaceAll(file)
        return plan
      }
      // The file's records keep their dates, so a sync still keeps the newest of each. Nothing is kept as deleted.
      for (const c of COLLECTIONS) {
        for (const id of plan.removes[c]) await write(() => loaded.store.remove(c, id))
        for (const x of plan.puts[c]) await write(() => loaded.store.put(c, x as never))
      }
      const settings = plan.settings
      if (settings) await write(() => loaded.store.putSettings(settings))
      setLoaded((l) => (l ? { ...l, ...plan.data, settings: settings ?? l.settings } : l))
      return plan
    },
    [replaceAll, setLoaded, write],
  )

  const loadDemo = useCallback(
    async (sports: readonly DemoSport[], withSessions: boolean) => {
      const loaded = current.current
      if (!loaded) return
      const demo = buildDemo({ sports, withSessions, today: todayIso() })
      const next = { ...loaded }
      for (const key of ['disciplines', 'exercises', 'programs', 'sessions', 'goals'] as const) {
        const have = new Set((loaded[key] as { id: string }[]).map((x) => x.id))
        const fresh = (demo[key] as { id: string }[]).filter((x) => !have.has(x.id))
        for (const x of fresh) await write(() => loaded.store.put(key, x as never))
        ;(next as Record<ListKey, unknown[]>)[key] = [...loaded[key], ...fresh]
      }
      const settings = Settings.parse({ ...loaded.settings, onboarded: true })
      await write(() => loaded.store.putSettings(settings))
      setLoaded({ ...next, settings })
    },
    [setLoaded, write],
  )

  const writePreset = useCallback(
    async (sports: readonly PresetSport[], withPrograms: boolean, only?: readonly PresetSlug[]) => {
      const loaded = current.current
      if (!loaded) return undefined
      const preset = buildPreset({
        sports,
        withPrograms,
        library: loaded,
        exerciseLanguage: loaded.settings.exerciseLanguage,
        ...(only ? { only } : {}),
      })
      const updatedAt = new Date().toISOString()
      const next = { ...loaded }
      const added = { exercises: 0, programs: 0 }
      for (const key of ['disciplines', 'exercises', 'programs'] as const) {
        const have = new Set(loaded[key].map((x) => x.id))
        const fresh = (preset[key] as { id: string }[]).filter((x) => !have.has(x.id)).map((x) => ({ ...x, updatedAt }))
        for (const x of fresh) await write(() => loaded.store.put(key, x as never))
        ;(next as Record<ListKey, unknown[]>)[key] = [...loaded[key], ...fresh]
        if (key !== 'disciplines') added[key] = fresh.length
      }
      setLoaded({ ...next })
      return { added, exercises: next.exercises }
    },
    [setLoaded, write],
  )

  const loadPreset = useCallback(
    async (sports: readonly PresetSport[], withPrograms: boolean) =>
      (await writePreset(sports, withPrograms))?.added ?? { exercises: 0, programs: 0 },
    [writePreset],
  )

  const addPresetExercise = useCallback(
    async (slug: PresetSlug) => {
      const sport = PRESET_EXERCISES.find((e) => e.slug === slug)?.sport
      if (!sport) return undefined
      const done = await writePreset([sport], false, [slug])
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
        await write(() => loaded.store.putTombstone({ collection: key, id, deletedAt }))
      }
      ;(next as Record<ListKey, unknown[]>)[key] = (loaded[key] as { id: string }[]).filter((x) => !ids.has(x.id))
    }
    setLoaded(next)
  }, [setLoaded, write])

  const value = useMemo<Data | null>(() => {
    if (!state) return null
    const exercises = sortedExercises(state.exercises)
    return {
      ...state,
      saveFailures,
      exercises,
      index: indexExercises(exercises),
      disciplineIndex: new Map(state.disciplines.map((d) => [d.id, d])),
      today,
      put,
      remove,
      updateSettings,
      replaceAll,
      importBackup,
      loadDemo,
      loadPreset,
      addPresetExercise,
      removeDemo,
    }
  }, [
    state,
    saveFailures,
    today,
    put,
    remove,
    updateSettings,
    replaceAll,
    importBackup,
    loadDemo,
    loadPreset,
    addPresetExercise,
    removeDemo,
  ])

  if (!value) return <>{fallback}</>
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
