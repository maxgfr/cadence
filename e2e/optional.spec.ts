import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

/** No serious or critical accessibility violation on the current screen. */
async function accessible(page: Page, screen: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
  const { violations } = await new AxeBuilder({ page }).analyze()
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    bad.map(
      (v) => `${screen}: ${v.id} ${v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary ?? ''}`).join('; ')}`,
    ),
  ).toEqual([])
}

test('optional exercises are offered beside the session, and one added becomes an entry', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.goto('./#/settings/presets')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add to my library' }).click()
  await expect(page.getByText(/exercises and 4 programs added/)).toBeVisible()

  // The program marks its optional exercises, in their place at the end of the day.
  await page.goto('./#/programs')
  await page.getByRole('link', { name: /^Push Pull Legs/ }).click()
  // A preset program is read, not edited: its planned exercises are items of each day's list, not buttons.
  const block = (text: RegExp) => page.locator('li li', { hasText: text })
  await expect(page.getByRole('button', { name: /^Shrug/ })).toHaveCount(0)
  const hammer = block(/^Hammer curl\s*Optional/)
  await expect(hammer).toBeVisible()
  await expect(block(/^Shrug/)).toBeVisible()
  await expect(block(/^Shrug\s*Optional/)).toHaveCount(0)
  await expect(block(/^Overhead triceps extension\s*Optional/)).toBeVisible()
  await expect(block(/^Ab crunch machine\s*Optional/)).toHaveCount(3)
  await expect(block(/^Cable crunch/)).toHaveCount(0)
  await expect(block(/^Leg press/)).toBeVisible()
  await expect(block(/^Leg press\s*Optional/)).toHaveCount(0)
  await accessible(page, 'program with optional blocks')

  // The Pull session starts with its required exercises; the optional ones are offered after them.
  await page
    .locator('li')
    .filter({ has: page.locator('li', { hasText: /^Hammer curl\s*Optional/ }) })
    .getByRole('button', { name: /^Start/ })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: 'Pull' })).toBeVisible()
  await expect(page.getByText('0 of 23 sets')).toBeVisible()
  await expect(page.getByRole('article', { name: 'Shrug' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Hammer curl' })).toHaveCount(0)
  const offered = page.getByRole('region', { name: 'Optional' })
  await expect(offered.getByText('Hammer curl', { exact: true })).toBeVisible()
  await expect(offered.getByText('3×10').first()).toBeVisible()
  await expect(offered.getByRole('button', { name: /to the session$/ })).toHaveCount(4)
  await accessible(page, 'log with optional exercises')

  // One tap: the hammer curl is an entry, pre-filled from its plan, and leaves the offer.
  await offered.getByRole('button', { name: 'Add Hammer curl to the session' }).click()
  const entry = page.getByRole('article', { name: 'Hammer curl' })
  await expect(entry).toBeVisible()
  await expect(entry.getByText('Plan 3×10')).toBeVisible()
  await expect(page.getByText('0 of 26 sets')).toBeVisible()
  await expect(offered.getByText('Hammer curl', { exact: true })).toHaveCount(0)
  await expect(offered.getByRole('button', { name: /to the session$/ })).toHaveCount(3)

  // It is stored with the session, and the others still wait: once the write lands, a reload still shows them all.
  // A reload before the write lands would abort it, so the test waits for it in the database first.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const open = indexedDB.open('cadence')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const all = open.result.transaction('sessions').objectStore('sessions').getAll()
              all.onerror = () => reject(all.error)
              all.onsuccess = () => {
                open.result.close()
                const sessions = all.result as { entries: { exerciseId: string }[] }[]
                resolve(sessions.flatMap((s) => s.entries).filter((e) => e.exerciseId === 'preset-hammer-curl').length)
              }
            }
          }),
      ),
    )
    .toBe(1)
  await page.reload()
  await expect(page.getByRole('article', { name: 'Hammer curl' })).toBeVisible()
  const waiting = page.getByRole('region', { name: 'Optional' })
  await expect(waiting.getByText('Lower back machine', { exact: true })).toBeVisible()
  await expect(waiting.getByText('Machine high row', { exact: true })).toBeVisible()
  await expect(waiting.getByText('Ab crunch machine', { exact: true })).toBeVisible()
})

test('a planned exercise can be made optional in the editor', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.goto('./#/settings/presets')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add to my library' }).click()
  await expect(page.getByText(/exercises and 4 programs added/)).toBeVisible()

  await page.goto('./#/programs')
  await page.getByRole('link', { name: /^Push Pull Legs/ }).click()
  // The preset follows the app: it is changed on a copy of their own.
  await expect(page.getByRole('note')).toContainText('updated automatically')
  await expect(page.getByRole('button', { name: /^Machine biceps curl/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Save/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Customize' }).click()
  await expect(page.getByText('Your copy is ready to edit')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Push Pull Legs — machines (copy)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Customize' })).toHaveCount(0)
  await page.getByRole('button', { name: /^Machine biceps curl/ }).click()
  const sheet = page.getByRole('dialog')
  const optional = sheet.getByRole('checkbox', { name: /^Optional/ })
  await expect(optional).not.toBeChecked()
  await optional.check()
  await sheet.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Machine biceps curl\s*Optional/ })).toBeVisible()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Program saved')).toBeVisible()

  // The preset is still there as it was, beside their copy.
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /^Push Pull Legs/ })).toHaveCount(2)
  await page
    .getByRole('link', { name: /^Push Pull Legs/ })
    .filter({ hasNotText: '(copy)' })
    .click()
  await expect(page.locator('li li', { hasText: /^Machine biceps curl/ })).toBeVisible()
  await expect(page.locator('li li', { hasText: /^Machine biceps curl\s*Optional/ })).toHaveCount(0)
})

test('a preset program stored by an older version of the app is rebuilt from the code on load', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await page.goto('./#/settings/presets')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add to my library' }).click()
  await expect(page.getByText(/exercises and 4 programs added/)).toBeVisible()

  // As an older version stored it: another name, fewer exercises a day, random ids.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('cadence')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('programs', 'readwrite')
          const programs = tx.objectStore('programs')
          const get = programs.get('preset-program-gym-machines-ppl')
          get.onsuccess = () => {
            const p = get.result
            p.name = 'Old Push Pull Legs'
            p.weeks = p.weeks.map((w: { id: string; days: { id: string; blocks: { id: string }[] }[] }) => ({
              ...w,
              id: crypto.randomUUID(),
              days: w.days.map((d) => ({
                ...d,
                id: crypto.randomUUID(),
                blocks: d.blocks.slice(0, 2).map((b) => ({ ...b, id: crypto.randomUUID() })),
              })),
            }))
            programs.put(p)
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
  await page.reload()
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /^Push Pull Legs/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Old Push Pull Legs/ })).toHaveCount(0)
  await page.getByRole('link', { name: /^Push Pull Legs/ }).click()
  await expect(page.locator('li li', { hasText: /^Hammer curl\s*Optional/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Customize' })).toBeVisible()
})
