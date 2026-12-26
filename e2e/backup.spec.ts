import { readFile } from 'node:fs/promises'
import { expect, type Page, test } from '@playwright/test'

async function startWithGymHistory(page: Page) {
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add and start' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await page.goto('./#/settings/demo')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Load the demo' }).click()
  await expect(page.getByText('Example data loaded: see Progress')).toBeVisible()
}

test('history alone comes back from a backup, without the programs', async ({ page }) => {
  await startWithGymHistory(page)

  // Export the history only: its sessions and the exercises they use, no program.
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /Export backup/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Export a backup' })
  for (const part of ['Exercises', 'Programs', 'Goals', 'Notes', 'Settings'])
    await sheet.getByRole('checkbox', { name: new RegExp(`^${part}`) }).uncheck()
  const downloading = page.waitForEvent('download')
  await sheet.getByRole('button', { name: 'Export', exact: true }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^cadence-history-\d{4}-\d{2}-\d{2}\.json$/)
  const path = (await download.path()) ?? ''
  const backup = JSON.parse(await readFile(path, 'utf8'))
  expect(backup.version).toBe(13)
  expect(backup.parts).toEqual(['history'])
  expect(backup.programs).toEqual([])
  expect(backup.sessions.length).toBeGreaterThan(0)
  expect(backup.exercises.length).toBeGreaterThan(0)
  const sessions = backup.sessions.length

  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()

  // The file holds the history only; added to the device, it comes back alone.
  await page.getByLabel('Backup file').setInputFiles(path)
  const importing = page.getByRole('dialog', { name: 'Import a backup' })
  await expect(importing.getByRole('checkbox', { name: /^History/ })).toBeChecked()
  await expect(importing.getByRole('checkbox', { name: /^Programs/ })).toBeDisabled()
  await expect(importing.getByRole('radio', { name: 'Add' })).toBeChecked()
  await importing.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText(new RegExp(`^Backup imported: ${sessions} sessions`))).toBeVisible()

  await page.getByRole('button', { name: /Export backup/ }).click()
  const after = page.getByRole('dialog', { name: 'Export a backup' })
  await expect(after.getByRole('checkbox', { name: new RegExp(`^History\\s*${sessions} sessions`) })).toBeVisible()
  await expect(after.getByRole('checkbox', { name: /^Programs\s*0 programs/ })).toBeVisible()
  await after.getByRole('button', { name: 'Close' }).click()

  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('heading', { name: 'No session logged yet' })).toHaveCount(0)
})

test('an import in place of the data says what it removed', async ({ page }) => {
  await startWithGymHistory(page)
  await page.goto('./#/notes')
  for (const text of ['Seat at 4', 'Belt on the third hole']) {
    await page.getByLabel('New note').fill(text)
    await page.getByRole('button', { name: 'Add note' }).click()
    await expect(page.getByRole('button', { name: new RegExp(`^${text}`) })).toBeVisible()
  }

  const at = '2026-12-01T10:00:00.000Z'
  const lists = { disciplines: [], exercises: [], programs: [], sessions: [], goals: [], deleted: [] }
  const replaceNotes = async (notes: { id: string; text: string; createdAt: string }[]) => {
    await page.goto('./#/settings')
    const file = { app: 'cadence', version: 13, exportedAt: at, settings: {}, ...lists, notes, parts: ['notes'] }
    await page
      .getByLabel('Backup file')
      .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
    const sheet = page.getByRole('dialog', { name: 'Import a backup' })
    await sheet.getByRole('radio', { name: 'Replace' }).check()
    await sheet.getByRole('button', { name: 'Import', exact: true }).click()
  }

  await replaceNotes([])
  await expect(page.getByText('Removed from this device: 2 notes', { exact: true })).toBeVisible()
  await expect(page.getByText(/^Nothing new/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()

  await replaceNotes([{ id: 'n1', text: 'Another device', createdAt: at }])
  await expect(page.getByText('Backup imported: 1 note. Removed from this device: 2 notes')).toBeVisible()
})

test('a backup holds what the browser refused to store', async ({ page }) => {
  await startWithGymHistory(page)
  await page.goto('./#/notes')
  await page.getByLabel('New note').fill('Stored note')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.getByRole('button', { name: /^Stored note/ })).toBeVisible()
  // The storage quota can be full (at the old address, many sites shared one).
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    }
  })
  await page.getByLabel('New note').fill('Only on the screen')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.getByRole('button', { name: /^Only on the screen/ })).toBeVisible()
  await expect(page.getByText(/^Storage for this site is full/)).toBeVisible()

  await page.goto('./#/settings')
  await page.getByRole('button', { name: /Export backup/ }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()
  const backup = JSON.parse(await readFile((await (await downloading).path()) ?? '', 'utf8'))
  expect(backup.notes.map((n: { text: string }) => n.text).sort()).toEqual(['Only on the screen', 'Stored note'])
  expect(backup.sessions.length).toBeGreaterThan(0)
})
