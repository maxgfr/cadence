import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import { sealedStore } from 'llm-connect'
import { currentMessages } from '../i18n/index.ts'
import type { Deleted, Discipline, Exercise, Goal, Note, Program, Session, Settings } from '../model/schemas.ts'
import { COLLECTIONS, type Store, sameRecords, type Whole } from './store.ts'

interface CadenceDB extends DBSchema {
  disciplines: { key: string; value: Discipline }
  exercises: { key: string; value: Exercise }
  programs: { key: string; value: Program }
  sessions: { key: string; value: Session; indexes: { date: string } }
  goals: { key: string; value: Goal }
  notes: { key: string; value: Note }
  meta: { key: string; value: Settings }
  /** Tombstones of deleted records, keyed by collection and id. */
  deleted: { key: [string, string]; value: Deleted }
}

/**
 * 2: the user's own disciplines (records of version 1 are migrated when the app loads them). 3: tombstones of deleted
 * records, for sync. 4: free notes.
 */
const DB_VERSION = 4

/**
 * Secrets live in `sealedDb` (`llm-connect`'s `sealedStore`, encrypted at rest with the name bound to each value),
 * apart from the data. `onReplaced` is called when a newer version of the app, open in another tab, needs the
 * database: the connection is closed first, or that tab would wait on this one with a blank screen.
 */
export async function idbStore(
  name = 'cadence',
  sealedDb = `${name}-sealed`,
  onReplaced: () => void = () => {},
): Promise<Store> {
  const db: IDBPDatabase<CadenceDB> = await openDB<CadenceDB>(name, DB_VERSION, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('exercises', { keyPath: 'id' })
        d.createObjectStore('programs', { keyPath: 'id' })
        d.createObjectStore('sessions', { keyPath: 'id' }).createIndex('date', 'date')
        d.createObjectStore('goals', { keyPath: 'id' })
        d.createObjectStore('meta')
      }
      if (oldVersion < 2) d.createObjectStore('disciplines', { keyPath: 'id' })
      if (oldVersion < 3) d.createObjectStore('deleted', { keyPath: ['collection', 'id'] })
      if (oldVersion < 4) d.createObjectStore('notes', { keyPath: 'id' })
    },
    blocking(_current, _wanted, event) {
      ;(event.target as IDBDatabase).close()
      onReplaced()
    },
  })
  const sealed = sealedStore({ dbName: sealedDb })

  return {
    all: (collection) => db.getAll(collection) as never,
    async put(collection, value) {
      await db.put(collection, value as never)
    },
    async remove(collection, id) {
      await db.delete(collection, id)
    },
    async replaceAll(next, expected) {
      const tx = db.transaction(
        ['disciplines', 'exercises', 'programs', 'sessions', 'goals', 'notes', 'meta', 'deleted'],
        'readwrite',
      )
      if (expected) {
        // Read in the transaction that writes: no other tab can save in between.
        const lists = await Promise.all(COLLECTIONS.map((c) => tx.objectStore(c as 'goals').getAll()))
        const here = Object.fromEntries(COLLECTIONS.map((c, i) => [c, lists[i]])) as unknown as Whole
        const tombs = await tx.objectStore('deleted').getAll()
        const settings = await tx.objectStore('meta').get('settings')
        if (
          !sameRecords({ ...here, deleted: tombs }, expected) ||
          settings?.updatedAt !== expected.settings.updatedAt
        ) {
          await tx.done
          return false
        }
      }
      for (const c of COLLECTIONS) {
        // One store type for all of them: the values were validated against their own schema by the caller.
        const store = tx.objectStore(c as 'goals')
        await store.clear()
        for (const v of next[c]) await store.put(v as Goal)
      }
      await tx.objectStore('meta').put(next.settings, 'settings')
      if (next.deleted) {
        const tombs = tx.objectStore('deleted')
        await tombs.clear()
        for (const d of next.deleted) await tombs.put(d)
      }
      await tx.done
      return true
    },
    tombstones: () => db.getAll('deleted'),
    async putTombstone(d) {
      await db.put('deleted', d)
    },
    getSettings: () => db.get('meta', 'settings'),
    async putSettings(s) {
      const tx = db.transaction('meta', 'readwrite')
      const put = tx.store.put(s, 'settings')
      // Committed without waiting for the answer: a page closed or reloaded right after a choice still keeps it.
      tx.commit()
      await Promise.all([put, tx.done])
    },
    async getSecret(key) {
      return (await sealed.get(key)) ?? undefined
    },
    /** Rejects when the value could not be encrypted and stored: it is never written in clear text. */
    async putSecret(key, value) {
      if (value === undefined || value === '') await sealed.delete(key)
      else if (!(await sealed.set(key, value))) throw new Error(currentMessages().core.secretNotStored)
    },
  }
}
