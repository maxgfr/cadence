import { expect, type Page } from '@playwright/test'

/** The athlete's own copy of a preset program, which they can change, open in the editor. Returns its name. */
export async function customize(page: Page, name: string): Promise<string> {
  await page.goto('./#/programs')
  await page.getByRole('link', { name }).first().click()
  await page.getByRole('button', { name: 'Customize' }).click()
  const copy = `${name} (copy)`
  await expect(page.getByRole('heading', { name: copy, level: 1 })).toBeVisible()
  return copy
}
