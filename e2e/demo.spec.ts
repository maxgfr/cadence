import { expect, type Page, test } from '@playwright/test'

const today = (page: Page) => expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()

test('starting with a sport brings its whole library and its programs, once each', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByText('288 exercises · 6 programs')).toBeVisible()
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Add and start' }).click()
  await today(page)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await expect(page.getByRole('region', { name: 'New session' }).getByRole('heading', { level: 2 }).nth(1)).toHaveText(
    'Push Pull Legs — machines',
  )
  // Still first once the app is opened again.
  await page.reload()
  await expect(page.getByRole('region', { name: 'New session' }).getByRole('heading', { level: 2 }).nth(1)).toHaveText(
    'Push Pull Legs — machines',
  )

  await page.goto('./#/exercises')
  await expect(page.getByText('288 exercises · 1 discipline')).toBeVisible()
  await expect(page.getByText('Back squat', { exact: true })).toHaveCount(1)

  // No example data came with it, and the presets page says what is there already.
  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('heading', { name: 'No session logged yet' })).toBeVisible()
  await page.goto('./#/settings/presets')
  await expect(page.getByRole('checkbox', { name: /^Gym Already added/ })).toBeDisabled()
  await expect(page.getByRole('checkbox', { name: /^Swimming/ })).toBeEnabled()
})

test('only what is picked is added: one program brings its exercises, not the library', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  const gym = page.getByRole('group', { name: 'Gym' })
  await gym.getByRole('checkbox', { name: /^All the exercises/ }).uncheck()
  for (const name of [
    /^Full body — machines \(3/,
    /^Upper Lower/,
    /^Full body — machines \(2/,
    /^Beginner/,
    /^5\/3\/1/,
  ])
    await gym.getByRole('checkbox', { name }).uncheck()
  await page.getByRole('button', { name: 'Add and start' }).click()
  await today(page)
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /^Push Pull Legs — machines/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /machines|Beginner|5\/3\/1/ })).toHaveCount(1)
  await page.goto('./#/exercises')
  await expect(page.getByText('22 exercises · 1 discipline')).toBeVisible()

  // The rest can be added later: what is there is shown as such.
  await page.goto('./#/settings/presets')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await expect(gym.getByRole('checkbox', { name: /^Push Pull Legs — machines Already added/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Add to my library' }).click()
  await expect(page.getByText('266 exercises and 5 programs added')).toBeVisible()
})

test('the demo is example data only, and goes without a trace', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Look around with example data' }).click()
  await today(page)
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /machines|Beginner/ })).toHaveCount(0)
  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('link', { name: /^Full body A/ }).first()).toBeVisible()

  await page.goto('./#/settings/demo')
  await expect(page.getByText(/^25 example sessions, 3 goals, 7 exercises, 3 disciplines\./)).toBeVisible()
  await page.getByRole('button', { name: 'Remove the demo…' }).click()
  await page.getByRole('button', { name: 'Remove the demo', exact: true }).click()
  await expect(page.getByText('Demo removed')).toBeVisible()
  await page.goto('./#/exercises')
  await expect(page.getByText('0 exercises · 0 disciplines')).toBeVisible()
  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('heading', { name: 'No session logged yet' })).toBeVisible()
})

test('with the storage of the browser full, presets still load and it is said once that they are not saved', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Cadence' })).toBeVisible()
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    }
  })
  for (const sport of [/^Gym/, /^Swimming/, /^Running/]) await page.getByRole('checkbox', { name: sport }).check()
  await page.getByRole('button', { name: 'Add and start' }).click()
  await today(page)
  await expect(page.getByText(/^Storage for this site is full/)).toBeVisible()
  expect(errors).toEqual([])
})
