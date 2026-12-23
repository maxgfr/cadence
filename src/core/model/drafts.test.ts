import { describe, expect, test } from 'bun:test'
import {
  closeDraft,
  type HeldDraft,
  type HeldDrafts,
  restoreDrafts,
  resumeDraft,
  startDraft,
  writeDraft,
} from './drafts.ts'
import type { Program } from './schemas.ts'

const program = (id: string, name = id): Program => ({
  id,
  name,
  goal: '',
  source: 'manual',
  weeks: [{ id: 'w', days: [] }],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
})
const draft = (key: string, untouched?: boolean): HeldDraft => ({ key, program: program(key), untouched })
const none: HeldDrafts<HeldDraft> = { current: null, aside: [] }
const keys = (h: HeldDrafts<HeldDraft>) => [h.current?.key, ...h.aside.map((d) => d.key)]

describe('several programs being written', () => {
  test('starting another keeps the first aside; going back to it swaps them', () => {
    const both = startDraft(startDraft(none, draft('first')), draft('second'))
    expect(keys(both)).toEqual(['second', 'first'])
    const back = resumeDraft(both, 'first')
    expect(keys(back)).toEqual(['first', 'second'])
    expect(resumeDraft(back, 'nowhere')).toBe(back)
  })

  test('one saved or discarded leaves the others', () => {
    const both = startDraft(startDraft(none, draft('first')), draft('second'))
    expect(keys(closeDraft(both))).toEqual([undefined, 'first'])
    expect(keys(resumeDraft(closeDraft(both), 'first'))).toEqual(['first'])
  })

  test('a blank program nothing was written in goes, one that was written in stays', () => {
    const blank = startDraft(none, draft('blank', true))
    expect(keys(startDraft(blank, draft('next')))).toEqual(['next'])
    // Shown in the editor as it is, it is still blank; a first change makes it one to keep.
    const { program: same } = draft('blank')
    expect(writeDraft(blank, blank.current?.program ?? same)).toBe(blank)
    const written = writeDraft(blank, program('blank', 'My split'))
    expect(keys(startDraft(written, draft('next')))).toEqual(['next', 'blank'])
    expect(startDraft(written, draft('next')).aside[0]?.program.name).toBe('My split')
  })

  test('two changes to one saved program are two drafts', () => {
    const mine = { ...draft('a'), program: program('p', 'Mine') }
    const coach = { ...draft('b'), program: program('p', 'From the coach') }
    const both = startDraft(startDraft(none, mine), coach)
    expect(both.current?.program.name).toBe('From the coach')
    expect(both.aside.map((d) => d.program.name)).toEqual(['Mine'])
  })

  test('forgotten ones come back as they were, beside what was started since', () => {
    const both = startDraft(startDraft(none, draft('first')), draft('second'))
    expect(restoreDrafts(none, both)).toEqual(both)
    expect(keys(restoreDrafts(startDraft(none, draft('since')), both))).toEqual(['since', 'second', 'first'])
  })

  test('what is typed for another program is not written over the draft', () => {
    const held = startDraft(none, draft('first'))
    expect(writeDraft(held, program('second'))).toBe(held)
  })
})
