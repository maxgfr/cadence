import { expect, type Page, test } from '@playwright/test'

/**
 * The page that brings over what this browser kept at the former address. The other half of it is served by another
 * site: a stand-in sends the same messages here.
 */
type Row = Record<string, unknown>
interface OldDatabase {
  name: string
  stores: { name: string; keyPath: string | null; keys: unknown[]; values: unknown[] }[]
}

const at = '2026-11-01T10:00:00.000Z'
const records = (name: string, values: Row[]) => ({ name, keyPath: 'id', keys: values.map((v) => v.id), values })

async function oldAddress(page: Page, databases: OldDatabase[]) {
  const half = `<button>Send</button><script>
    const databases = ${JSON.stringify(databases)}
    let id = 0
    const waiting = new Map()
    addEventListener('message', ({ data }) => { if ('answer' in data) waiting.get(data.answer)?.(data.error) })
    const send = (step, data) => new Promise((resolve, reject) => {
      waiting.set(id, (error) => (error ? reject(new Error(error)) : resolve()))
      opener.postMessage({ step, id: id++, data }, '*')
    })
    document.querySelector('button').onclick = async () => {
      let records = 0
      for (const { name, stores } of databases) {
        await send('database', { name, version: 4, stores: stores.map((s) => ({ name: s.name, keyPath: s.keyPath, autoIncrement: false, indexes: [] })) })
        for (const { name: store, keys, values } of stores) {
          if (keys.length) await send('records', { store, keys, values })
          await send('counted', { store, count: keys.length })
          records += keys.length
        }
      }
      await send('settings', { entries: [] })
      await send('end', { databases: databases.length, records, files: 0, settings: 0, skipped: 0 })
    }
  </script>`
  await page
    .context()
    .route('https://maxgfr.github.io/**', (route) => route.fulfill({ contentType: 'text/html', body: half }))
}

async function bring(page: Page) {
  await expect(page.getByRole('button', { name: 'Copy my data' })).toBeEnabled()
  const box = page.getByRole('checkbox')
  if (await box.isVisible()) await box.check()
  const [old] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'Copy my data' }).click(),
  ])
  await old.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByRole('status')).toContainText('Done:')
}

const ids = (page: Page, database: string, store: string) =>
  page.evaluate(
    async ([name, from]) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name as string)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const keys = await new Promise<string[]>((resolve) => {
        const all = db
          .transaction(from as string)
          .objectStore(from as string)
          .getAllKeys()
        all.onsuccess = () => resolve(all.result.map(String))
      })
      db.close()
      return keys
    },
    [database, store],
  )

const session = (id: string, title: string) => ({
  id,
  date: '2026-11-01',
  title,
  entries: [],
  createdAt: at,
  updatedAt: at,
})
const exercise = (id: string, name: string) => ({
  id,
  name,
  metric: 'weight_reps',
  muscles: ['chest'],
  createdAt: at,
  updatedAt: at,
})

const old: OldDatabase[] = [
  {
    name: 'cadence',
    stores: [
      { name: 'deleted', keyPath: null, keys: [], values: [] },
      records('exercises', [exercise('mine', 'My own press')]),
      records('sessions', [session('before', 'Old session')]),
    ],
  },
  { name: 'cadence-sealed', stores: [{ name: 'secrets', keyPath: null, keys: [], values: [] }] },
]

test('the data of the old address joins what was saved here since', async ({ page }) => {
  await oldAddress(page, old)
  await page.goto('./')
  await page.getByRole('checkbox', { name: /Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  const exercises = await ids(page, 'cadence', 'exercises')
  const programs = await ids(page, 'cadence', 'programs')
  expect(exercises.length).toBeGreaterThan(0)
  await page.evaluate(
    async (value) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open('cadence')
        open.onsuccess = () => resolve(open.result)
      })
      const tx = db.transaction(['sessions', 'deleted'], 'readwrite')
      tx.objectStore('sessions').put(value)
      tx.objectStore('deleted').put({ collection: 'exercises', id: 'mine', deletedAt: value.updatedAt })
      await new Promise((resolve) => {
        tx.oncomplete = resolve
      })
      db.close()
    },
    session('since', 'Session logged since the move'),
  )

  await page.goto('./move.html')
  await bring(page)

  expect((await ids(page, 'cadence', 'sessions')).sort()).toEqual(['before', 'since'])
  expect((await ids(page, 'cadence', 'exercises')).sort()).toEqual([...exercises, 'mine'].sort())
  expect(await ids(page, 'cadence', 'programs')).toEqual(programs)
  // Asked for again: the next sync must not delete it.
  expect(await ids(page, 'cadence', 'deleted')).toEqual([])
  await page.goto('./#/exercises')
  await expect(page.getByText('My own press')).toBeVisible()
})

test('the data of the old address fills an app not used yet', async ({ page }) => {
  await oldAddress(page, old)
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Start empty' })).toBeVisible()
  await page.goto('./move.html')
  await bring(page)
  expect(await ids(page, 'cadence', 'sessions')).toEqual(['before'])
  expect(await ids(page, 'cadence', 'exercises')).toEqual(['mine'])
})

/** The page is the same on every site: where the records of an app may depend on one another, they are not mixed. */
test('another app has its data replaced, after saying so, but never by nothing', async ({ page }) => {
  await oldAddress(page, [
    { name: 'other', stores: [records('items', [{ id: 'old' }])] },
    { name: 'unused', stores: [records('items', [])] },
  ])
  await page.goto('./move.html')
  await page.evaluate(async () => {
    for (const name of ['other', 'unused']) {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open(name, 4)
        open.onupgradeneeded = () => open.result.createObjectStore('items', { keyPath: 'id' })
        open.onsuccess = () => resolve(open.result)
      })
      const tx = db.transaction('items', 'readwrite')
      tx.objectStore('items').put({ id: 'since' })
      await new Promise((resolve) => {
        tx.oncomplete = resolve
      })
      db.close()
    }
  })
  await page.reload()
  await expect(page.getByText(/what you made here since the move is lost, so export it first/)).toBeVisible()
  await bring(page)
  expect(await ids(page, 'other', 'items')).toEqual(['old'])
  expect(await ids(page, 'unused', 'items')).toEqual(['since'])
})
