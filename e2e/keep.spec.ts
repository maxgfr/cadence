import { expect, type Page, test } from '@playwright/test'

async function startWithGym(page: Page) {
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add and start' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
}

const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })

async function startFullBody(page: Page) {
  await page
    .getByRole('region', { name: 'Beginner full body' })
    .getByRole('button', { name: /^Full body A/ })
    .first()
    .click()
  await expect(page.getByRole('heading', { name: /^Full body A/, level: 1 })).toBeVisible()
}

async function addNote(page: Page, text: string) {
  await page.getByLabel('New note').fill(text)
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.getByRole('button', { name: new RegExp(`^${text}`) })).toBeVisible()
}

test('a program being written outlives another screen and a reload', async ({ page }) => {
  await startWithGym(page)
  await tab(page, 'Programs').click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await page.getByRole('button', { name: 'Add session' }).click()
  await tab(page, 'Today').click()
  await page.reload()
  await tab(page, 'Programs').click()
  await page.getByRole('link', { name: /^My split.*Draft, not saved yet/ }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My split')
  await expect(page.getByRole('textbox', { name: 'Session 2', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('My split saved')).toBeVisible()
  await tab(page, 'Programs').click()
  await expect(page.getByText('Draft, not saved yet')).toHaveCount(0)
})

test('starting another program keeps the one being written', async ({ page }) => {
  await startWithGym(page)
  const programs = tab(page, 'Programs')
  await programs.click()
  // Opened and left as it is, a blank program leaves nothing behind.
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await programs.click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await programs.click()
  await expect(page.getByText('Draft, not saved yet')).toHaveCount(1)

  await page.getByRole('button', { name: /A week-by-week plan/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My plan')
  await programs.click()
  await page.reload()
  await expect(page.getByText('Draft, not saved yet')).toHaveCount(2)
  await page.getByRole('button', { name: /^My split.*Draft, not saved yet/ }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My split')
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('My split saved')).toBeVisible()

  await programs.click()
  await page.getByRole('button', { name: /^My plan.*Draft, not saved yet/ }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My plan')
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page.getByText('Draft, not saved yet')).toHaveCount(0)
})

test('changes to a saved program wait for Save or Discard', async ({ page }) => {
  await startWithGym(page)
  await tab(page, 'Programs').click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('My split saved')).toBeVisible()

  await page.getByLabel('Name', { exact: true }).fill('My longer split')
  await tab(page, 'Today').click()
  await page.reload()
  await tab(page, 'Programs').click()
  await page.getByRole('link', { name: /^My split/ }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My longer split')
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My split')

  await page.getByLabel('Name', { exact: true }).fill('My longer split')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Program saved')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My longer split')
  await expect(page.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0)
})

test('a note being typed outlives another screen, a reload and its sheet closing', async ({ page }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await page.getByLabel('New note').fill('Seat at 4')
  await tab(page, 'Today').click()
  await page.reload()
  await page.goto('./#/notes')
  await expect(page.getByLabel('New note')).toHaveValue('Seat at 4')
  await page.getByRole('button', { name: 'Add note' }).click()
  const note = page.getByRole('button', { name: /^Seat at 4/ })
  await note.click()
  const text = page.getByRole('dialog').getByLabel('Note')
  await text.fill('Seat at 4, back at 2')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await note.click()
  await expect(text).toHaveValue('Seat at 4, back at 2')
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await note.click()
  await expect(text).toHaveValue('Seat at 4')
})

test('the next note can be started while the last one is being saved', async ({ page }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await page.getByLabel('New note').fill('First note')
  // In one go, as a slow phone would see it: the save cannot finish before the next words are typed.
  await page.getByLabel('New note').evaluate((field) => {
    if (!(field instanceof HTMLTextAreaElement)) throw new Error('not a text area')
    field.form?.requestSubmit()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Second note')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(page.getByRole('button', { name: /^First note/ })).toBeVisible()
  await expect(page.getByLabel('New note')).toHaveValue('Second note')
})

test('two tabs show and keep each other’s changes', async ({ page, context }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await addNote(page, 'From the first tab')
  const other = await context.newPage()
  await other.goto('./#/notes')
  await expect(other.getByRole('button', { name: /^From the first tab/ })).toBeVisible()
  await addNote(other, 'From the second tab')
  await expect(page.getByRole('button', { name: /^From the second tab/ })).toBeVisible()

  // Settings are one record: a change here used to put back the units chosen there.
  await other.goto('./#/settings')
  await other.getByRole('radio', { name: 'lb' }).check()
  await page.goto('./#/settings')
  await expect(page.getByRole('radio', { name: 'lb' })).toBeChecked()
  await page.getByRole('radio', { name: 'Dark' }).check()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'lb' })).toBeChecked()
})

test('two tabs on one session keep each other’s sets', async ({ page, context }) => {
  await startWithGym(page)
  await startFullBody(page)
  const other = await context.newPage()
  await other.goto(page.url())
  await other.getByRole('button', { name: 'Back squat, set 1 done' }).click()
  const first = page.getByRole('button', { name: 'Back squat, set 1 done' })
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Back squat, set 2 done' }).click()
  await expect(other.getByRole('button', { name: 'Back squat, set 2 done' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(first).toHaveAttribute('aria-pressed', 'true')
})

test('a session discarded in one tab is gone from the other, and does not come back', async ({ page, context }) => {
  await startWithGym(page)
  await startFullBody(page)
  const other = await context.newPage()
  await other.goto(page.url())
  await other.getByRole('button', { name: 'Back squat, set 1 done' }).click()
  await expect(page.getByRole('button', { name: 'Back squat, set 1 done' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Discard session' }).click()
  await expect(page).toHaveURL(/#\/$/)
  await expect(other.getByRole('heading', { name: 'Session not found' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Back squat, set 2 done' })).toHaveCount(0)

  // Undone where it was discarded, it is back on both, as it was.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(other.getByRole('button', { name: 'Back squat, set 1 done' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('link', { name: 'Resume session' })).toHaveCount(1)
})

test('an erase and an import in place of the data can be undone', async ({ page }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await addNote(page, 'Months of notes')
  await page.goto('./#/settings')
  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.goto('./#/notes')
  await expect(page.getByRole('button', { name: /^Months of notes/ })).toBeVisible()

  await page.goto('./#/settings')
  const at = '2026-12-01T10:00:00.000Z'
  const lists = { disciplines: [], exercises: [], programs: [], sessions: [], goals: [], deleted: [] }
  const notes = [{ id: 'n1', text: 'Another device', createdAt: at }]
  const backup = { app: 'cadence', version: 13, exportedAt: at, settings: {}, ...lists, notes }
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('radio', { name: 'Replace' }).check()
  await sheet.getByRole('button', { name: 'Import', exact: true }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.goto('./#/notes')
  await expect(page.getByRole('button', { name: /^Months of notes/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Another device/ })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: /^Months of notes/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Another device/ })).toHaveCount(0)
})

test('undoing an erase brings back what was being written too', async ({ page }) => {
  await startWithGym(page)
  await tab(page, 'Programs').click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await page.goto('./#/notes')
  await page.getByLabel('New note').fill('Half a note')

  await page.goto('./#/settings')
  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('All training data erased')).toHaveCount(0)

  await tab(page, 'Programs').click()
  await expect(page.getByRole('link', { name: /^My split.*Draft, not saved yet/ })).toBeVisible()
  await page.goto('./#/notes')
  await expect(page.getByLabel('New note')).toHaveValue('Half a note')
  await page.reload()
  await expect(page.getByLabel('New note')).toHaveValue('Half a note')
  await tab(page, 'Programs').click()
  await expect(page.getByRole('link', { name: /^My split.*Draft, not saved yet/ })).toBeVisible()
})

test('undoing an erase or an import keeps what another tab saved since', async ({ page, context }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await addNote(page, 'Months of notes')
  const other = await context.newPage()
  await other.goto('./#/notes')
  await page.goto('./#/settings')
  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(other.getByRole('button', { name: /^Months of notes/ })).toHaveCount(0)
  await addNote(other, 'Written after the erase')
  await page.getByRole('button', { name: 'Undo' }).click()
  for (const tabPage of [other, page]) {
    await tabPage.goto('./#/notes')
    await expect(tabPage.getByRole('button', { name: /^Months of notes/ })).toBeVisible()
    await expect(tabPage.getByRole('button', { name: /^Written after the erase/ })).toBeVisible()
  }

  await page.goto('./#/settings')
  const at = '2026-12-01T10:00:00.000Z'
  const lists = { disciplines: [], exercises: [], programs: [], sessions: [], goals: [], notes: [], deleted: [] }
  const backup = { app: 'cadence', version: 13, exportedAt: at, settings: {}, ...lists, parts: ['notes'] }
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('radio', { name: 'Replace' }).check()
  await sheet.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(other.getByRole('button', { name: /^Months of notes/ })).toHaveCount(0)
  await addNote(other, 'Written after the import')
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.goto('./#/notes')
  await expect(page.getByRole('button', { name: /^Months of notes/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Written after the import/ })).toBeVisible()
})

test('data that cannot be read is said on every screen, and left as it is', async ({ page }) => {
  await startWithGym(page)
  await page.goto('./#/notes')
  await addNote(page, 'Still there')
  await page.evaluate(() => sessionStorage.setItem('broken', '1'))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('broken'))
      IDBObjectStore.prototype.getAll = () => {
        throw new DOMException('damaged', 'UnknownError')
      }
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('could not be read')
  await page.evaluate(() => sessionStorage.removeItem('broken'))
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByRole('button', { name: /^Still there/ })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('one stored setting of another version does not hide the training data', async ({ page }) => {
  await startWithGym(page)
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('cadence')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('meta', 'readwrite')
          const read = tx.objectStore('meta').get('settings')
          read.onsuccess = () => tx.objectStore('meta').put({ ...read.result, theme: 'sepia' }, 'settings')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
        }
      }),
  )
  await page.reload()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Full body A/ }).first()).toBeVisible()
})

test('undoing a removed exercise keeps the sets ticked since', async ({ page }) => {
  await startWithGym(page)
  await startFullBody(page)
  const cards = page.getByRole('article')
  const count = await cards.count()
  await page
    .getByRole('button', { name: /^Remove / })
    .filter({ hasNotText: 'set' })
    .last()
    .click()
  await expect(cards).toHaveCount(count - 1)
  await page.getByRole('button', { name: 'Back squat, set 1 done' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(cards).toHaveCount(count)
  await expect(page.getByRole('button', { name: 'Back squat, set 1 done' })).toHaveAttribute('aria-pressed', 'true')
})

test('the rest goes on while another screen is open', async ({ page }) => {
  await startWithGym(page)
  await startFullBody(page)
  await page.getByRole('button', { name: /^Rest .* after Back squat$/ }).click()
  await expect(page.getByRole('region', { name: 'Rest timer' })).toBeVisible()
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await page.getByRole('link', { name: 'Resume session' }).click()
  await expect(page.getByRole('region', { name: 'Rest timer' })).toBeVisible()
  await page.getByRole('button', { name: 'Skip rest' }).click()
  await expect(page.getByRole('region', { name: 'Rest timer' })).toHaveCount(0)
})

test('the app shortcut to log a session opens Today', async ({ page }) => {
  await startWithGym(page)
  await page.goto('./#/log')
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible()
})

test('a keyboard skips to the content of the screen it is on', async ({ page }) => {
  await startWithGym(page)
  await tab(page, 'Programs').click()
  await expect(page.getByRole('heading', { name: 'Programs', level: 1 })).toBeVisible()
  const skip = page.getByText('Skip to content')
  await skip.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()
  await expect(page).toHaveURL(/#\/programs$/)
  await expect(page.getByRole('heading', { name: 'Programs', level: 1 })).toBeVisible()
})

test('a session whose name was cleared is saved under one, and its backup can be read back', async ({ page }) => {
  await startWithGym(page)
  await tab(page, 'Programs').click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await page.getByRole('textbox', { name: 'Session 1', exact: true }).fill('')
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('My split saved')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Session 1', exact: true })).toHaveValue('Session 1')

  await page.goto('./#/settings')
  await page.getByRole('button', { name: /Export backup/ }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByLabel('Backup file').setInputFiles((await (await downloading).path()) ?? '')
  await expect(page.getByRole('dialog', { name: 'Import a backup' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('presets added here do not write over an exercise another tab just saved', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.goto('./#/settings/presets')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  // Saved elsewhere, this tab not told yet.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('cadence')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('exercises', 'readwrite')
          const exercise = { id: 'preset-back-squat', name: 'Back squat', metric: 'weight_reps', notes: 'Feet wide' }
          tx.objectStore('exercises').put(exercise)
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
  await page.getByRole('button', { name: 'Add to my library' }).click()
  await expect(page.getByText(/exercises and 6 programs added/)).toBeVisible()
  const notes = await page.evaluate(
    () =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open('cadence')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const get = open.result.transaction('exercises').objectStore('exercises').get('preset-back-squat')
          get.onerror = () => reject(get.error)
          get.onsuccess = () => {
            open.result.close()
            resolve(get.result?.notes)
          }
        }
      }),
  )
  expect(notes).toBe('Feet wide')
})
