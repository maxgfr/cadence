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
