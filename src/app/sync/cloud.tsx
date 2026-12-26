import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation } from 'wouter'
import type { Backup } from '../../core/model/schemas.ts'
import type { CloudOutcome } from '../../core/sync/cloud.ts'
import { type CloudConfig, parseCloudConfig, targetId } from '../../core/sync/cloudConfig.ts'
import type { CloudSecrets } from '../../core/sync/protocol.ts'
import type { CloudErrorCode } from '../../core/sync/remote.ts'
import { parseConfig, useAi } from '../ai.tsx'
import { useData } from '../data.tsx'
import { readCloudNote, writeCloudNote } from './cloudNotes.ts'

/** Stored encrypted, next to the AI key: neither ever goes into a backup or into the synced data. */
const CONFIG_KEY = 'cloud.config'

/** How long after a change the data goes: a set follows another, and a rename is typed letter by letter. */
const AFTER_CHANGE_MS = 10_000
/** Coming back to the app sooner than this after a sync does not start another. */
const FRESH_MS = 5 * 60_000

export type CloudFailure = CloudErrorCode | 'failed'
export type CloudResult = { ok: true; outcome: CloudOutcome } | { ok: false; code: CloudFailure }

interface Cloud {
  /** False until the stored settings are read. */
  loaded: boolean
  config: CloudConfig | undefined
  syncing: boolean
  /** Why the last sync failed; undefined once one succeeded. */
  failure: CloudFailure | undefined
  /** When this device last synced with the file. */
  last: Date | undefined
  /** Syncs with the file these settings name, then keeps them: settings that do not work are never stored. */
  connect(config: CloudConfig): Promise<CloudResult>
  sync(): Promise<CloudResult>
  /** Turning it off also stops the sync under way. */
  setAuto(auto: boolean): Promise<void>
  /** Keeps automatic syncs back for this long: what was just done may be undone, and must not be in the file by then. */
  wait(ms: number): void
  /** Forgets the settings on this device. The file stays where it is. */
  turnOff(): Promise<void>
  /** The settings a sync between two devices hands over, and what to do with those of the other device. */
  secrets(): Promise<CloudSecrets | undefined>
  take(theirs: CloudSecrets): Promise<boolean>
}

const CloudContext = createContext<Cloud | null>(null)

export function useCloud(): Cloud {
  const c = useContext(CloudContext)
  if (!c) throw new Error('useCloud outside CloudProvider')
  return c
}

/** One sync at a time on this device, whichever tab asks; an automatic one gives way to one already running. */
async function alone<T>(wait: boolean, run: () => Promise<T>): Promise<T | undefined> {
  if (!navigator.locks) return run()
  return navigator.locks.request('cadence-cloud', { ifAvailable: !wait }, async (lock) => (lock ? run() : undefined))
}

class Stopped extends Error {}

/** A screen that holds a copy of what it edits: a sync waits until it is left. */
const isEditing = (location: string) => location.startsWith('/log/') || /^\/programs\/./.test(location)

export function CloudProvider({ children }: { children: ReactNode }) {
  const data = useData()
  const ai = useAi()
  const [location] = useLocation()
  const { store } = data
  const [loaded, setLoaded] = useState(false)
  const [config, setConfig] = useState<CloudConfig>()
  const [running, setRunning] = useState(0)
  const [failure, setFailure] = useState<CloudFailure>()
  const [last, setLast] = useState<Date>()
  // A sync lasts longer than a render: it reads the latest of each from here.
  const latest = useRef({ data, ai, config, location })
  useLayoutEffect(() => {
    latest.current = { data, ai, config, location }
  })
  /** Counts the times a running sync must no longer change this device: turned off, or the data erased. */
  const stopped = useRef(0)

  const show = useCallback((next: CloudConfig | undefined) => {
    // At once, not at the next render: what runs next must not use the settings before.
    latest.current = { ...latest.current, config: next }
    setConfig(next)
    const at = next && readCloudNote(targetId(next.target))?.at
    setLast(at ? new Date(at) : undefined)
  }, [])

  useEffect(() => {
    let live = true
    store
      .getSecret(CONFIG_KEY)
      .catch(() => undefined)
      .then((raw) => {
        if (!live) return
        show(parseCloudConfig(raw))
        setLoaded(true)
      })
    return () => {
      live = false
    }
  }, [store, show])

  /** `manual`: asked for, so it waits for another tab's. `setUp`: the storage is new, and is checked first. */
  const run = useCallback(
    async (using: CloudConfig, manual: boolean, setUp = false): Promise<CloudResult | undefined> => {
      const turn = stopped.current
      setRunning((n) => n + 1)
      try {
        // The encryption (WebAssembly) and the storages load with the first sync.
        const [{ baseOf, checkConditions, runCloudSync }, { openRemote }] = await Promise.all([
          import('../../core/sync/cloud.ts'),
          import('../../core/sync/remote.ts'),
        ])
        const id = targetId(using.target)
        /**
         * Rejects once this sync must leave the device alone: turned off meanwhile, here or in another tab (the data may
         * have been erased since), or a program was opened, whose editor would save its older copy over the new one.
         */
        const goOn = async () => {
          const still = manual || parseCloudConfig(await store.getSecret(CONFIG_KEY))?.auto
          if (stopped.current !== turn || !still || isEditing(latest.current.location)) throw new Stopped()
        }
        const remote = openRemote(using.target)
        /** This device's data as it is, whatever `runCloudSync` is given. */
        let raw: Backup | undefined
        const outcome = await alone(manual, async () => {
          const done = await runCloudSync(
            remote,
            using.key,
            {
              snapshot: async () => {
                // Stopped meanwhile: what was put here since (an import) must not go into the file either.
                await goOn()
                const secrets = await latest.current.ai.secrets()
                raw = await latest.current.data.snapshot()
                // A sync always leaves a device set up: sent otherwise, the file would never be the same as the device.
                const backup = { ...raw, settings: { ...raw.settings, onboarded: true } }
                return { backup, ...(secrets ? { ai: secrets } : {}) }
              },
              apply: async (merged, theirs) => {
                await goOn()
                if (merged && raw) await latest.current.data.applySync(merged, raw)
                if (!theirs) return
                // Saved here while the file was on its way: that is newer.
                const mine = await latest.current.ai.secrets()
                if ((mine?.savedAt ?? '') >= (theirs.savedAt ?? '') && mine) return
                await latest.current.ai.save(parseConfig(theirs.config), theirs.key, theirs.savedAt)
              },
            },
            readCloudNote(id)?.base,
          )
          // GitHub always refuses another version, and would keep each try as a commit.
          if (setUp && using.target.kind !== 'github') await checkConditions(remote)
          return done
        })
        if (!outcome) return undefined
        const at = new Date()
        writeCloudNote(id, { at: at.toISOString(), base: baseOf(outcome.merged) })
        if (stopped.current === turn) setLast(at)
        setFailure(undefined)
        return { ok: true, outcome }
      } catch (e) {
        if (e instanceof Stopped) return undefined
        const { CloudError } = await import('../../core/sync/remote.ts').catch(() => ({ CloudError: undefined }))
        const code = CloudError && e instanceof CloudError ? e.code : 'failed'
        setFailure(code)
        return { ok: false, code }
      } finally {
        setRunning((n) => n - 1)
      }
    },
    [store],
  )

  const keep = useCallback(
    async (next: CloudConfig | undefined, raw = JSON.stringify(next)) => {
      await store.putSecret(CONFIG_KEY, raw)
      show(next)
    },
    [store, show],
  )

  const connect = useCallback(
    async (given: CloudConfig): Promise<CloudResult> => {
      const turn = stopped.current
      const result = (await run(given, true, true)) ?? { ok: false, code: 'failed' }
      // The data was erased before this ended: it must not come back by itself.
      if (result.ok) await keep(stopped.current === turn ? given : { ...given, auto: false })
      return result
    },
    [run, keep],
  )

  const sync = useCallback(async (): Promise<CloudResult> => {
    const using = latest.current.config
    return (using && (await run(using, true))) ?? { ok: false, code: 'failed' }
  }, [run])

  const setAuto = useCallback(
    async (auto: boolean) => {
      if (!auto) stopped.current++
      const using = latest.current.config
      if (!using || using.auto === auto) return
      // The date stays: this is a choice of this device, not newer settings for the others.
      await keep({ ...using, auto })
    },
    [keep],
  )

  const turnOff = useCallback(async () => {
    stopped.current++
    // The date tells a paired device, whose settings are older, not to bring them back here.
    await keep(undefined, JSON.stringify({ savedAt: new Date().toISOString() }))
    setFailure(undefined)
  }, [keep])

  const secrets = useCallback(async (): Promise<CloudSecrets | undefined> => {
    const raw = await store.getSecret(CONFIG_KEY)
    if (!raw) return undefined
    const { savedAt } = JSON.parse(raw) as { savedAt?: string }
    return { config: raw, ...(savedAt ? { savedAt } : {}) }
  }, [store])

  const take = useCallback(
    async (theirs: CloudSecrets) => {
      const next = parseCloudConfig(theirs.config)
      // Turned off over there: this device keeps its own.
      if (!next) return false
      const mine = latest.current.config
      await keep({ ...next, auto: mine?.auto ?? next.auto })
      return true
    },
    [keep],
  )

  // ——— By itself ———

  /** Something changed here that no sync has taken yet. */
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tried = useRef(0)
  const notBefore = useRef(0)
  const auto = useCallback(async () => {
    clearTimeout(timer.current)
    timer.current = undefined
    const { location: at, data: d } = latest.current
    const left = notBefore.current - Date.now()
    if (left > 0) {
      timer.current = setTimeout(auto, left)
      return
    }
    // As stored: another tab may have turned it off, or changed it.
    const using = parseCloudConfig(await store.getSecret(CONFIG_KEY).catch(() => undefined))
    if (JSON.stringify(using) !== JSON.stringify(latest.current.config)) show(using)
    if (!using?.auto || !d.persistent || isEditing(at) || navigator.onLine === false) return
    tried.current = Date.now()
    dirty.current = false
    const result = await run(using, false)
    if (result?.ok) return
    dirty.current = true
    // Another one was on its way, perhaps from before the change: this one goes after it.
    if (!result && !timer.current) timer.current = setTimeout(auto, AFTER_CHANGE_MS)
  }, [run, store, show])

  const wait = useCallback((ms: number) => {
    notBefore.current = Date.now() + ms
  }, [])

  // Once the settings are read, and each time automatic syncs are turned on.
  const on = loaded && config?.auto === true
  useEffect(() => {
    if (on) auto()
    return () => clearTimeout(timer.current)
  }, [on, auto])

  // After a change, the last of a series.
  const { settings, disciplines, exercises, programs, sessions, goals, notes } = data
  const aiConfig = ai.config
  const seen = useRef<unknown[] | undefined>(undefined)
  useEffect(() => {
    const now = [settings, disciplines, exercises, programs, sessions, goals, notes, aiConfig]
    const before = seen.current
    seen.current = now
    if (!before || now.every((x, i) => x === before[i])) return
    dirty.current = true
    if (!on) return
    clearTimeout(timer.current)
    timer.current = setTimeout(auto, AFTER_CHANGE_MS)
  }, [on, auto, settings, disciplines, exercises, programs, sessions, goals, notes, aiConfig])

  // Leaving a session or a program: what was postponed goes now.
  const editing = isEditing(location)
  useEffect(() => {
    if (on && !editing && dirty.current) auto()
  }, [on, editing, auto])

  // Leaving the app, coming back to it, and the network coming back.
  useEffect(() => {
    if (!on) return
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden'
      if (dirty.current || (!hidden && Date.now() - tried.current > FRESH_MS)) auto()
    }
    const onOnline = () => auto()
    document.addEventListener('visibilitychange', onVisibility)
    addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      removeEventListener('online', onOnline)
    }
  }, [on, auto])

  const syncing = running > 0
  const value = useMemo<Cloud>(
    () => ({ loaded, config, syncing, failure, last, connect, sync, setAuto, wait, turnOff, secrets, take }),
    [loaded, config, syncing, failure, last, connect, sync, setAuto, wait, turnOff, secrets, take],
  )
  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>
}
