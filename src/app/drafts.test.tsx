import { afterEach, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DraftProvider, useDraft } from './drafts.tsx'

const globals = globalThis as { localStorage?: unknown }
const before = globals.localStorage
afterEach(() => {
  globals.localStorage = before
})

let drafts: ReturnType<typeof useDraft> | undefined
function Reader() {
  drafts = useDraft()
  return null
}

/** What the app has in hand once opened on a device that kept this. */
function opened(kept: Record<string, unknown>) {
  const texts = new Map(Object.entries(kept).map(([name, v]) => [`cadence:kept:${name}`, JSON.stringify(v)]))
  globals.localStorage = { getItem: (key: string) => texts.get(key) ?? null }
  renderToStaticMarkup(
    <DraftProvider>
      <Reader />
    </DraftProvider>,
  )
}

test('unsaved work whose duplicated week has a long name is still there after a reload', () => {
  const at = '2026-12-01T10:00:00.000Z'
  // The editor names a duplicate after the week it copies: "… (copy)" can go over what a saved program holds.
  const weeks = [{ id: 'w', name: `${'w'.repeat(60)} (copy)`, days: [] }]
  const program = { id: 'p', name: 'Plan', goal: '', source: 'manual', weeks, createdAt: at, updatedAt: at }
  const draft = { key: 'k', program, newExercises: [], newDisciplines: [], notes: [], origin: 'new' }
  opened({ draft, drafts: [{ ...draft, key: 'other' }], edits: { p: program } })
  expect(drafts?.draft?.program.weeks).toEqual(weeks)
  expect(drafts?.aside.map((d) => d.key)).toEqual(['other'])
  expect(Object.keys(drafts?.edits ?? {})).toEqual(['p'])
})
