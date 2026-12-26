import { expect, test } from '@playwright/test'

test('starting with the demo brings the whole library of the sport and its programs, once each', async ({ page }) => {
  await page.goto('./')
  const gym = page.getByRole('checkbox', { name: /^Gym/ })
  await expect(page.getByText(/bodyweight: 29\d exercises\. Programs: Push Pull Legs — machines/)).toBeVisible()
  await gym.check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()

  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  // The complete programs come first, the shorter examples after.
  await expect(
    page.getByRole('region', { name: 'New session' }).getByRole('heading', { level: 2 }).nth(1),
  ).toContainText('— machines')

  await page.goto('./#/exercises')
  await expect(page.getByRole('button', { name: /Machine lateral raise/ })).toBeVisible()
  await expect(page.getByText('Back squat', { exact: true })).toHaveCount(1)
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /^Push Pull Legs — machines/ })).toHaveCount(1)
  await expect(page.getByRole('link', { name: /^5\/3\/1-style strength/ })).toHaveCount(1)
  await expect(page.getByRole('link', { name: /^Push, pull, legs/ })).toHaveCount(0)

  // Taking the demo away leaves the library whole.
  await page.goto('./#/settings/demo')
  await page.getByRole('button', { name: 'Remove the demo…' }).click()
  await page.getByRole('button', { name: 'Remove the demo', exact: true }).click()
  await expect(page.getByText('Demo removed')).toBeVisible()
  await page.goto('./#/exercises')
  await expect(page.getByText('Back squat', { exact: true })).toHaveCount(1)
})

test('with the storage of the browser full, the demo still loads and says once that it is not saved', async ({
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
  for (const sport of [/^Gym/, /^Swimming/, /^Track/]) await page.getByRole('checkbox', { name: sport }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await expect(page.getByText(/^Storage for this site is full/)).toBeVisible()
  expect(errors).toEqual([])
})
