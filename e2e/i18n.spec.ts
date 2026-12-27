import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { LANGUAGE_NAMES, type Locale, messagesFor } from '../src/core/i18n/index.ts'

/** No serious or critical accessibility violation, and nothing wider than the screen or cut in the tab bar. */
async function check(page: Page, screen: string) {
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
  expect(bad.map((v) => `${screen}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`)).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `${screen}: horizontal scroll`).toBeLessThanOrEqual(0)
  // Labels of controls stay whole: a tab, button or segment whose text is wider than its box is cut.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('nav a span, button, [role="radio"] + span, label')]
      .filter(
        (el) =>
          el instanceof HTMLElement &&
          el.offsetParent !== null &&
          !el.classList.contains('sr-only') &&
          el.scrollWidth > el.clientWidth + 1,
      )
      .map((el) => el.textContent?.trim()),
  )
  expect(cut, `${screen}: cut labels`).toEqual([])
  // Tab labels stay on one line (they would break, hyphenated, rather than overflow).
  const wrapped = await page.evaluate(() =>
    [...document.querySelectorAll('nav a span')]
      .filter((el) => el instanceof HTMLElement && el.offsetParent !== null)
      .filter((el) => el.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(el).lineHeight) * 1.5)
      .map((el) => el.textContent?.trim()),
  )
  expect(wrapped, `${screen}: tab labels on two lines`).toEqual([])
}

for (const locale of ['fr', 'de'] as const satisfies readonly Locale[]) {
  test.describe(`${locale} interface`, () => {
    test.use({ locale: locale === 'fr' ? 'fr-FR' : 'de-DE' })
    const t = messagesFor(locale)

    test('opens in English, and once picked is used from the demo to a logged set', async ({ page, isMobile }) => {
      // The narrowest phones in use.
      if (isMobile) await page.setViewportSize({ width: 360, height: 740 })
      await page.goto('./')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(page.getByRole('radio', { name: 'English' })).toBeChecked()
      await page.getByRole('radio', { name: LANGUAGE_NAMES[locale] }).check()
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await check(page, 'welcome')
      await page.getByRole('checkbox', { name: new RegExp(`^${t.presets.sport.gym}`) }).check()
      await page.getByRole('button', { name: t.welcome.start }).click()

      await expect(page.getByRole('heading', { name: t.today.newSession })).toBeVisible()
      await check(page, 'today')
      for (const path of ['programs', 'progress', 'exercises', 'settings']) {
        await page.goto(`./#/${path}`)
        await check(page, path)
      }

      // Logging: decimals with a comma, and names in English until another language is chosen for them.
      const { programs, plans } = messagesFor('en').presets
      await page.goto('./')
      await page
        .getByRole('region', { name: programs['beginner-full-body'].name })
        .getByRole('button', { name: new RegExp(`^${plans.days.fullBodyA}`) })
        .first()
        .click()
      const squat = messagesFor('en').presets.exercises['back-squat']
      const weight = page.getByLabel(t.log.setField(squat, 1, 'kg'))
      await weight.fill('82,5')
      await weight.blur()
      await expect(weight).toHaveValue('82,5')
      await check(page, 'log')

      await page.goto('./#/settings')
      await page
        .getByRole('combobox', { name: t.settings.exerciseLanguage })
        .selectOption({ label: LANGUAGE_NAMES[locale] })
      await page.goto('./#/exercises')
      await expect(page.getByText(t.presets.exercises['back-squat'], { exact: true })).toBeVisible()
      await expect(page.getByText(squat, { exact: true })).toHaveCount(0)
      await page.goto('./#/programs')
      await expect(page.getByText(t.presets.programs['beginner-full-body'].name, { exact: true }).first()).toBeVisible()
      await expect(page.getByText(programs['beginner-full-body'].name, { exact: true })).toHaveCount(0)
    })

    test('the language can be changed in Settings, the system one included', async ({ page }) => {
      await page.goto('./')
      const en = messagesFor('en')
      await page.getByRole('button', { name: en.welcome.startEmpty }).click()
      await page.goto('./#/settings')
      const picker = (m: typeof t) => page.getByRole('combobox', { name: m.settings.language, exact: true })
      const title = (m: typeof t) => page.getByRole('heading', { name: m.settings.title, level: 1 })
      await expect(title(en)).toBeVisible()
      await expect(picker(en)).toHaveValue('en')
      await picker(en).selectOption({ label: LANGUAGE_NAMES[locale] })
      await page.reload()
      await expect(title(t)).toBeVisible()
      await picker(t).selectOption({ label: 'English' })
      await expect(title(en)).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await picker(en).selectOption({ label: en.settings.languageSystem })
      await page.reload()
      await expect(title(t)).toBeVisible()
    })
  })
}

test('the French page opens the app in French for that visit, and a language picked there wins', async ({ page }) => {
  const html = page.locator('html')
  await page.goto('./about/fr/index.html')
  await page.getByRole('link', { name: 'Ouvrir Cadence' }).click()
  await expect(html).toHaveAttribute('lang', 'fr')
  await page.goto('./')
  await expect(html).toHaveAttribute('lang', 'en')
  await page.goto('./?lang=fr&kept=1')
  await page.getByRole('button', { name: messagesFor('fr').welcome.startEmpty }).click()
  await page.goto('./?lang=fr&kept=1#/settings')
  const picker = page.getByRole('combobox', { name: messagesFor('fr').settings.language, exact: true })
  await expect(picker).toHaveValue('fr')
  await picker.selectOption('en')
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page).toHaveURL(/\?kept=1#\/settings$/)
  await page.reload()
  await expect(html).toHaveAttribute('lang', 'en')
})
