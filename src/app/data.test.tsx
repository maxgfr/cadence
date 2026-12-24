import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Backup, Note } from '../core/model/schemas.ts'
import { idbStore } from '../core/storage/idb.ts'
import { mergeSnapshots } from '../core/sync/merge.ts'
import { type Data, DataProvider, useData } from './data.tsx'

// The provider renders no element of its own: what React asks of the page to mount it is all there is here.
const nothing = () => {}
const listening = { addEventListener: nothing, removeEventListener: nothing }
const page = { nodeType: 9, ...listening, activeElement: null, defaultView: { HTMLIFrameElement: class {} } }
const container = () =>
  ({
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    ...listening,
  }) as unknown as HTMLElement

const note = (id: string): Note => ({ id, text: `Note ${id}`, createdAt: '2026-12-01T10:00:00.000Z' })
const ids = (notes: readonly Note[]) => notes.map((n) => n.id).sort()

let shown: Data | undefined
/** The data as the screens have it now. */
const data = (): Data => {
  if (!shown) throw new Error('not loaded')
  return shown
}
function Reader() {
  shown = useData()
  return null
}

const globals = globalThis as Record<string, unknown>
let root: Root

beforeEach(async () => {
  globals.document = page
  globals.window = globalThis
  globals.IS_REACT_ACT_ENVIRONMENT = true
  root = createRoot(container())
  await act(async () => {
    root.render(
      <DataProvider fallback={null}>
        <Reader />
      </DataProvider>,
    )
  })
  // What is stored is read first; what a render changes shows once `act` is over.
  for (let i = 0; i < 200 && !shown; i++) await act(() => new Promise<void>((r) => setTimeout(r, 5)))
  await act(async () => {
    await data().replaceAll({ ...(await data().snapshot()), notes: [note('before')], deleted: [] })
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  shown = undefined
  for (const name of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
})

/** Both what the screens show and what a reload would read. */
async function expectNotes(expected: string[]) {
  expect(ids(data().notes)).toEqual(expected)
  expect(ids(await (await idbStore()).all('notes'))).toEqual(expected)
}

const fileWith = async (...notes: Note[]): Promise<Backup> => ({ ...(await data().snapshot()), notes })

describe('a change made while everything is being replaced', () => {
  test('a record saved during an import stays', async () => {
    const file = await fileWith(note('imported'))
    await act(async () => {
      const importing = data().importBackup(file, ['notes'], 'add')
      await Promise.all([importing, data().put('notes', note('meanwhile'))])
    })
    await expectNotes(['before', 'imported', 'meanwhile'])
  })

  test('a record deleted during an import stays deleted', async () => {
    const file = await fileWith(note('imported'))
    await act(async () => {
      const importing = data().importBackup(file, ['notes'], 'add')
      await Promise.all([importing, data().remove('notes', 'before')])
    })
    await expectNotes(['imported'])
  })

  test('a record saved during the undo of an import stays', async () => {
    const file = await fileWith(note('imported'))
    await act(async () => {
      const done = await data().importBackup(file, ['notes'], 'add')
      await Promise.all([done?.undo(), data().put('notes', note('meanwhile'))])
    })
    await expectNotes(['before', 'meanwhile'])
  })

  test('a record saved during an erase and its undo stays', async () => {
    await act(async () => {
      const erasing = data().erase()
      await data().put('notes', note('first'))
      const undo = await erasing
      await Promise.all([undo(), data().put('notes', note('second'))])
    })
    await expectNotes(['before', 'first', 'second'])
  })

  test('a setting chosen during an import of other settings stays, and theirs too', async () => {
    const file = await fileWith()
    file.settings = { ...file.settings, weightUnit: 'lb' }
    await act(async () => {
      const importing = data().importBackup(file, ['settings'], 'add')
      await Promise.all([importing, data().updateSettings({ theme: 'dark' })])
    })
    expect(data().settings).toMatchObject({ weightUnit: 'lb', theme: 'dark' })
    expect(await (await idbStore()).getSettings()).toMatchObject({ weightUnit: 'lb', theme: 'dark' })
  })

  test('a change that fails does not hold up the next ones', async () => {
    await act(async () => {
      const broken = data().importBackup({} as Backup, ['notes'], 'add')
      await expect(broken).rejects.toThrow()
      await data().put('notes', note('after'))
    })
    await expectNotes(['after', 'before'])
  })
})

describe('a change made between the snapshot of a sync and its end', () => {
  /** What the merge gives from this device as it is now and another one with these notes, and what this one held. */
  const mergedWith = async (...notes: Note[]) => {
    const here = await data().snapshot()
    return [mergeSnapshots(here, { ...here, notes }).merged, here] as const
  }

  test('a record saved meanwhile stays, with those of the other device', async () => {
    await act(async () => {
      const [merged, here] = await mergedWith(note('theirs'))
      await data().put('notes', note('meanwhile'))
      await data().applySync(merged, here)
    })
    await expectNotes(['before', 'meanwhile', 'theirs'])
  })

  test('a record changed meanwhile keeps the change', async () => {
    await act(async () => {
      const [merged, here] = await mergedWith()
      await data().put('notes', { ...note('before'), text: 'Changed' })
      await data().applySync(merged, here)
    })
    expect(data().notes.map((n) => n.text)).toEqual(['Changed'])
  })

  test('a record deleted meanwhile stays deleted, for the next sync too', async () => {
    await act(async () => {
      const [merged, here] = await mergedWith(note('theirs'))
      await data().remove('notes', 'before')
      await data().applySync(merged, here)
    })
    await expectNotes(['theirs'])
    expect((await data().snapshot()).deleted.map((d) => d.id)).toContain('before')
  })

  test('a setting chosen meanwhile stays', async () => {
    await act(async () => {
      await data().updateSettings({ theme: 'light' })
      const [merged, here] = await mergedWith()
      // Settings are dated to the millisecond.
      await new Promise((r) => setTimeout(r, 2))
      await data().updateSettings({ theme: 'dark' })
      await data().applySync(merged, here)
    })
    expect(data().settings.theme).toBe('dark')
  })

  test('what the other device deleted goes, when nothing changed it here', async () => {
    await act(async () => {
      const here = await data().snapshot()
      const deleted = [{ collection: 'notes' as const, id: 'before', deletedAt: new Date().toISOString() }]
      const { merged } = mergeSnapshots(here, { ...here, notes: [], deleted })
      await data().applySync(merged, here)
    })
    await expectNotes([])
  })
})
