import { readFile } from 'node:fs/promises'
import { expect, type Page, test } from '@playwright/test'

/** What is typed in a form is what is stored, and what is not touched stays as it was. */

const AT = '2026-12-01T10:00:00.000Z'

/** Starts empty, with these records brought by a backup. */
async function startWith(page: Page, lists: Record<string, unknown[]>, settings: Record<string, unknown> = {}) {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.goto('./#/settings')
  const none = { disciplines: [], exercises: [], programs: [], sessions: [], goals: [], notes: [], deleted: [] }
  const backup = { app: 'cadence', version: 13, exportedAt: AT, settings, ...none, ...lists }
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('dialog').getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/** What the app has now, as its own backup says it. */
async function exported(page: Page) {
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /Export backup/ }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()
  return JSON.parse(await readFile((await (await downloading).path()) ?? '', 'utf8'))
}

test('a goal on a time under a minute is set from its suggestion, and edited', async ({ page }) => {
  const sprint = { id: 'sprint', name: 'Sprint 60 m', metric: 'distance_time', distance: 60 }
  const session = {
    id: 's1',
    date: '2026-12-01',
    title: 'Track',
    entries: [{ id: 'e1', exerciseId: 'sprint', sets: [{ time: 7.5, done: true }] }],
    status: 'done',
  }
  await startWith(page, { exercises: [sprint], sessions: [session] })
  await page.goto('./#/progress?goal=new&exercise=sprint')
  const target = page.getByLabel('Target time (seconds or m:ss)')
  await expect(target).toHaveValue(/^\d(\.\d)?$/)
  await page.getByRole('button', { name: 'Set goal' }).click()
  await expect(page.getByText('Goal set')).toBeVisible()
  await page.getByRole('button', { name: /^Sprint 60 m: / }).click()
  await page.getByRole('button', { name: 'Save goal' }).click()
  await expect(page.getByText('Goal updated')).toBeVisible()
})

const squat = { id: 'squat', name: 'Squat', metric: 'weight_reps' }
const done = {
  id: 's1',
  date: '2026-12-01',
  title: 'Leg day',
  entries: [{ id: 'e1', exerciseId: 'squat', sets: [{ reps: 5, weight: 100, done: true }] }],
  status: 'done',
  duration: 50,
  rpe: 8,
  notes: 'Knee hurts',
}

test('the duration typed when finishing stays when the rest ends behind the sheet', async ({ page }) => {
  await startWith(page, {
    exercises: [squat],
    sessions: [{ ...done, status: 'active', startedAt: AT, duration: undefined }],
  })
  await page.clock.install({ time: '2026-12-01T10:40:00.000Z' })
  await page.goto('./#/log/s1')
  await page.getByRole('button', { name: /after Squat$/ }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Duration (minutes)').fill('55')
  // A minute and a half of rest, then the few seconds its end is shown: the screen behind changes.
  await page.clock.runFor(100_000)
  await expect(sheet.getByLabel('Duration (minutes)')).toHaveValue('55')
})

test('what is cleared when finishing a session again is gone from it', async ({ page }) => {
  await startWith(page, { exercises: [squat], sessions: [done] })
  await page.goto('./#/progress/sessions/s1')
  await page.getByRole('button', { name: 'Edit sets' }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Notes').fill('')
  await sheet.getByLabel('Duration (minutes)').fill('')
  await sheet.getByRole('button', { name: /^RPE 8/ }).click()
  await sheet.getByRole('button', { name: 'Save session' }).click()
  await expect(page.getByText('Session saved.')).toBeVisible()
  await expect(page.getByText('Knee hurts')).toHaveCount(0)
  const [session] = (await exported(page)).sessions
  expect(session.status).toBe('done')
  expect([session.duration, session.rpe, session.notes]).toEqual([undefined, undefined, undefined])
})

test('editing the details of a session keeps the long name its program gave it', async ({ page }) => {
  const title = `${'Upper body, heavy and slow '.repeat(3)}· Week 3, the hard one`
  expect(title.length).toBeGreaterThan(80)
  await startWith(page, { exercises: [squat], sessions: [{ ...done, title }] })
  await page.goto('./#/progress/sessions/s1')
  await page.getByRole('button', { name: 'Edit details' }).click()
  await page.getByRole('dialog').getByLabel('Duration (minutes)').fill('45')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Session updated')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
})

const programOf = (block: Record<string, unknown>) => ({
  id: 'p1',
  name: 'Mine',
  goal: '',
  layout: 'sessions',
  weeks: [{ id: 'w1', days: [{ id: 'd1', name: 'Legs', blocks: [{ id: 'b1', sets: 3, ...block }] }] }],
  source: 'manual',
  createdAt: AT,
  updatedAt: AT,
})

test('editing the notes of a planned exercise changes nothing else of it', async ({ page }) => {
  const block = {
    exerciseId: 'squat',
    reps: 5,
    intensity: { kind: 'kg', value: 61.25 },
    perSet: [
      { reps: 5, value: 61.25 },
      { reps: 4, value: 63.75 },
      { reps: 3, value: 66.25 },
    ],
  }
  await startWith(page, { exercises: [squat], programs: [programOf(block)] }, { mode: 'advanced' })
  await page.goto('./#/programs/p1')
  await page.getByRole('button', { name: /^Squat/ }).click()
  await page.getByRole('dialog').getByLabel('Notes').fill('Belt on')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Program saved')).toBeVisible()
  const [program] = (await exported(page)).programs
  expect(program.weeks[0].days[0].blocks[0]).toMatchObject({ ...block, notes: 'Belt on' })
})

test('a send-off under half a second does not spoil the backup', async ({ page }) => {
  const swim = { id: 'swim', name: 'Freestyle', metric: 'distance_time' }
  await startWith(page, { exercises: [swim], programs: [programOf({ exerciseId: 'swim', distance: 50 })] })
  await page.goto('./#/programs/p1')
  await page.getByRole('button', { name: /^Freestyle/ }).click()
  await page.getByLabel('Send-off interval (m:ss)').fill('0.4')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Program saved')).toBeVisible()
  const backup = JSON.stringify(await exported(page))
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) })
  await expect(page.getByRole('dialog', { name: 'Import a backup' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('editing the notes of an exercise in yards keeps its distance in metres', async ({ page }) => {
  const sprint = { id: 'sprint', name: 'Sprint 100 m', metric: 'distance_time', distance: 100 }
  await startWith(page, { exercises: [sprint] }, { distanceUnit: 'yd' })
  await page.goto('./#/exercises')
  await page.getByRole('button', { name: /^Sprint 100 m/ }).click()
  await page.getByLabel('My notes').fill('Spikes')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const [exercise] = (await exported(page)).exercises
  expect(exercise).toMatchObject({ distance: 100, notes: 'Spikes' })
})

test('erasing with a double click can still be undone', async ({ page }) => {
  await startWith(page, { exercises: [squat], sessions: [done] })
  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).dblclick()
  await expect(page.getByText('All training data erased').first()).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).first().click()
  await page.goto('./#/exercises')
  await expect(page.getByRole('button', { name: /^Squat/ })).toBeVisible()
})
