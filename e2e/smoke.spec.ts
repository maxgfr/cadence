import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { answerWith, coachAnswer, connectMockModel, isCoach, openCoach } from './mockModel.ts'

/** No serious or critical accessibility violation on the current screen. */
async function accessible(page: Page, screen: string) {
  // Colours are measured once entrances (toasts, sheets) have finished fading in.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        // A cancelled animation (a sheet closed mid-way) rejects: it is finished all the same.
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

test('demo sport → logged session → record and chart → backup round trip', async ({ page, isMobile }) => {
  await page.goto('./')

  // First run: mode, units, and a demo sport to start from.
  await expect(page.getByRole('heading', { name: 'Cadence' })).toBeVisible()
  await accessible(page, 'welcome')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()

  // The demo's first program is current: Today shows its next session, pre-filled.
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await accessible(page, 'today')
  await page
    .getByRole('region', { name: 'Beginner full body' })
    .getByRole('button', { name: /^Full body A/ })
    .first()
    .click()

  // Log two sets of squats.
  await expect(page.getByRole('heading', { name: 'Full body A · Week 1' })).toBeVisible()
  for (const [set, kg] of [
    [1, '80'],
    [2, '85'],
  ] as const) {
    await page.getByLabel(`Back squat, set ${set}, kg`).fill(kg)
    await page.getByRole('button', { name: `Back squat, set ${set} done` }).click()
  }
  // Ticking a set starts no timer: the rest is started by hand.
  await expect(page.getByRole('timer')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Rest timer' })).toHaveCount(0)
  await page.getByRole('button', { name: /^Rest .* after Back squat$/ }).click()
  await expect(page.getByRole('region', { name: 'Rest timer' })).toBeVisible()
  await accessible(page, 'log')
  await page.getByRole('button', { name: 'Skip rest' }).click()
  await page.getByRole('button', { name: 'Finish' }).click()
  await page.getByLabel('Duration (minutes)').fill('55')
  await page.getByRole('button', { name: /RPE 8/ }).click()
  await page.getByRole('button', { name: 'Save session' }).click()

  // The summary shows the record (85 kg × 5 → e1RM 99.2 kg).
  await expect(page.getByText('Session saved')).toBeVisible()
  await expect(page.getByRole('link', { name: /Back squat.*99\.2\skg/ })).toBeVisible()
  await accessible(page, 'session')

  // Progress: calendar, the exercise, the record.
  await page.goto('./#/progress')
  await expect(page.getByRole('img', { name: '1 training days in the last 16 weeks' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Back squat.*99\.2\skg/ })).toBeVisible()
  await accessible(page, 'progress')

  // A goal starts from the record, with a target suggested from it.
  await page.getByRole('link', { name: 'Set a goal on Back squat' }).click()
  await expect(page.getByText(/^Now 99\.2\skg, your best so far$/)).toBeVisible()
  await expect(page.getByLabel('Target estimated 1RM (kg)')).not.toHaveValue('')
  await accessible(page, 'new goal')
  await page.getByRole('button', { name: 'Set goal' }).click()
  await expect(page.getByText('Goal set')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Back squat: estimated 1RM/ })).toBeVisible()

  // Any exercise takes a goal, picked by sport, in what it is measured by: here the reps of a set.
  await page.getByRole('button', { name: 'Add goal' }).click()
  const sheet = page.getByRole('dialog', { name: 'New goal' })
  await sheet.getByLabel('Sport').selectOption({ label: 'Gym' })
  await sheet.getByLabel('Exercise', { exact: true }).selectOption({ label: 'Pull-up' })
  await expect(page.getByText('The goal is on the most reps in a set, as the exercise is measured.')).toBeVisible()
  await page.getByLabel('Target reps in a set').fill('12')
  await page.getByRole('button', { name: 'Set goal' }).click()
  await expect(page.getByRole('button', { name: /^Pull-up: 12\sreps in a set/ })).toBeVisible()

  // Backup: export, erase, import, and the session is back.
  await page.goto('./#/settings')
  await accessible(page, 'settings')
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: /Export backup/ }).click()
  await accessible(page, 'export backup')
  await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()
  const file = await (await downloading).path()
  await page.getByRole('button', { name: 'Erase all training data…' }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()
  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('heading', { name: 'No session logged yet' })).toBeVisible()
  await page.goto('./#/settings')
  await page.getByLabel('Backup file').setInputFiles(file)
  await accessible(page, 'import backup')
  await page.getByRole('dialog').getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByText(/^Backup imported: 1 session, .*6 programs/)).toBeVisible()
  // History is a view of Progress; old links still lead there.
  await page.goto('./#/history')
  await expect(page.getByRole('radio', { name: 'History' })).toBeChecked()
  await expect(page.getByRole('link', { name: /Full body A · Week 1/ })).toBeVisible()
  await page.getByRole('link', { name: /Full body A · Week 1/ }).click()
  await page.getByRole('button', { name: 'Edit details' }).click()
  await page.getByLabel('Name').fill('Heavy squat day')
  await accessible(page, 'edit session')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Heavy squat day', level: 1 })).toBeVisible()

  // A session done becomes a program to repeat, asking for what was lifted.
  await page.getByRole('button', { name: 'Make it a program' }).click()
  await expect(page.getByText(/^Your session as a program to repeat/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Back squat 2×5' })).toBeVisible()
  await accessible(page, 'program from a session')
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('Heavy squat day saved')).toBeVisible()

  if (isMobile) {
    // Phones: the tab bar, no horizontal scroll.
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  }
})

test('another screen opens at its top, and going back finds the place left', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Exercises' }).click()
  await expect(page.getByRole('heading', { name: 'Exercises', level: 1 })).toBeVisible()
  await page.evaluate(() => scrollTo(0, 400))
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(400)

  await nav.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  expect(await page.evaluate(() => scrollY)).toBe(0)

  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Exercises', level: 1 })).toBeVisible()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(400)
})

test('a title longer than the screen in one word is cut, not the page widened', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Programs', exact: true }).click()
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  const name = 'Ganzkörperkrafttrainingsprogrammübersicht'
  await page.getByLabel('Name', { exact: true }).fill(name)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('starting empty: create a discipline and an exercise from the picker, mid-session', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await expect(page.getByRole('heading', { name: 'Start your training log' })).toBeVisible()
  // Opened from Today, the demo screen of Settings offers no way back into another tab.
  await page.getByRole('link', { name: 'Load a demo sport' }).click()
  await expect(page.getByRole('heading', { name: 'Demo', level: 1 })).toBeVisible()
  await expect(page.locator('main').getByRole('link', { name: 'Settings' })).toHaveCount(0)
  // Opened from Settings, it goes back there.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('link', { name: /^Demo/ }).click()
  await page.locator('main').getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click()
  await page.getByRole('button', { name: 'Start a session' }).click()
  await page.getByRole('button', { name: 'Add exercise' }).click()
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Campus board')
  await page.getByRole('button', { name: 'Create “Campus board”' }).click()
  await expect(page.getByLabel('Name')).toHaveValue('Campus board')
  // No discipline is chosen for you.
  await expect(page.getByLabel('Discipline')).toHaveValue('')
  await page.getByLabel('Discipline').selectOption({ label: 'New discipline…' })
  await page.getByLabel('New discipline').fill('Climbing')
  await page.getByLabel('Measured by').selectOption({ label: 'Reps (bodyweight)' })
  await accessible(page, 'new exercise')
  await page.getByRole('button', { name: 'Add exercise' }).last().click()
  // Picked straight into the session.
  await expect(page.getByRole('heading', { name: 'Campus board' })).toBeVisible()
  await page.goto('./#/exercises')
  await expect(page.getByRole('button', { name: /Climbing/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Campus board/ })).toBeVisible()
  await accessible(page, 'exercises')
})

test('advanced mode shows per-set effort; AI stays out of the way until set up', async ({ page }) => {
  await page.goto('./')
  await page.getByText('Advanced', { exact: true }).click()
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await page.getByRole('button', { name: /^Gym/ }).click()
  await page.getByRole('button', { name: 'Add exercise' }).click()
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('bench')
  await page.getByRole('button', { name: 'Barbell bench press', exact: true }).click()
  await expect(page.getByLabel('Barbell bench press, set 1, RPE')).toBeVisible()
  await page.goto('./#/programs')
  await expect(page.getByRole('link', { name: /Design with AI \(optional\)/ })).toBeVisible()
  // The demo is managed from Settings only.
  await expect(page.getByRole('link', { name: /Demo programs/ })).toHaveCount(0)
  // No coach until a model is set up: no bubble anywhere, and its old link lands on Today, nothing open.
  await expect(page.getByRole('button', { name: 'Coach', exact: true })).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Coach' })).toHaveCount(0)
  await page.goto('./#/coach')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a set of sessions: written once, then Today runs the next one or any other', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await page.goto('./#/programs')
  await page.getByRole('button', { name: /A set of sessions/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('My split')
  await page.getByRole('textbox', { name: 'Session 1', exact: true }).fill('Leg day')
  await page.getByRole('button', { name: 'Add exercise' }).click()
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('squat')
  await page.getByRole('button', { name: 'Back squat' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Add session' }).click()
  await page.getByRole('textbox', { name: 'Session 2', exact: true }).fill('Bodyweight')
  await page.getByRole('button', { name: 'Add exercise' }).last().click()
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('push')
  await page.getByRole('button', { name: 'Push-up', exact: true }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('radio', { name: 'Week by week' })).not.toBeChecked()
  await accessible(page, 'set of sessions')
  await page.getByRole('button', { name: 'Save program' }).click()
  await expect(page.getByText('My split saved')).toBeVisible()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click()
  // Every session of every program is on Today, ready to start; no program is "the" current one.
  await expect(page.getByRole('button', { name: /^Leg day/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'My split' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Beginner full body' })).toBeVisible()
  await accessible(page, 'choose a session')
  await page.getByRole('button', { name: /^Bodyweight/ }).click()
  await expect(page.getByRole('heading', { name: 'Bodyweight', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Push-up' })).toBeVisible()

  // A session with sets done stays in progress while another starts.
  await page.getByRole('button', { name: 'Push-up, set 1 done' }).click()
  await page.getByRole('link', { name: 'Back' }).click()
  await expect(page.getByRole('link', { name: 'Resume session' })).toBeVisible()
  await page.getByRole('button', { name: /^Leg day/ }).click()
  await expect(page.getByRole('heading', { name: 'Leg day', level: 1 })).toBeVisible()
  await page.getByRole('link', { name: 'Back' }).click()
  await expect(page.getByRole('link', { name: 'Resume session' })).toHaveCount(2)
  await accessible(page, 'sessions in progress')

  // Bodyweight is finished from its own card, Leg day stays under way: this week's todo shows both.
  await page.getByRole('region', { name: 'Bodyweight' }).getByRole('link', { name: 'Resume session' }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Save session' }).click()
  await expect(page.getByText('Session saved.')).toBeVisible()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click()
  const week = page.getByRole('region', { name: 'My split' })
  await expect(week.getByRole('button', { name: /^Leg day.*In progress/ })).toBeVisible()
  await expect(week.getByText(/^Done /)).toBeVisible()
  await expect(week.getByText(/1 of 2 done/)).toBeVisible()
  await accessible(page, 'week todo')
  await page.goto('./#/progress?view=history')
  await expect(page.getByRole('link', { name: /^Bodyweight/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'In progress' })).toHaveCount(0)
})

test('the week todo ticks what is finished, by tabs or by going back', async ({ page }) => {
  const todayTab = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' })
  const week = page.getByRole('region', { name: 'Beginner full body' })
  const finish = async () => {
    await page.getByRole('button', { name: 'Finish' }).click()
    await page.getByRole('button', { name: 'Save session' }).click()
    await expect(page.getByText('Session saved')).toBeVisible()
  }
  await page.goto('./')
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()

  // Full body A, finished, then Today through the tab.
  await page
    .getByRole('region', { name: 'Beginner full body' })
    .getByRole('button', { name: /^Full body A/ })
    .first()
    .click()
  await finish()
  await todayTab.click()
  await expect(week.getByText(/1 of 3 done/)).toBeVisible()

  // Full body A again, from the same row: the week's second Full body A is the one ticked. Back by the browser.
  await page
    .getByRole('button', { name: /^Full body A/ })
    .nth(1)
    .click()
  await finish()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible()
  await expect(week.getByText(/2 of 3 done/)).toBeVisible()
  await expect(week.getByRole('button', { name: /^Full body B To do/ })).toBeVisible()
})

test.describe('with a mocked model', () => {
  // page.route does not see a request a service worker takes, and the worker can take over the page mid-test.
  test.use({ serviceWorkers: 'block' })

  test('the coach proposes exercises, picked and edited before they reach the library', async ({ page }) => {
    const proposal = {
      exercises: [
        ['Campus board', 'reps'],
        ['Dead hang', 'time'],
        ['Hangboard repeaters', 'time'],
      ].map(([name, metric]) => ({
        name,
        discipline: 'Climbing',
        metric,
        distanceMeters: null,
        pace: null,
        muscles: null,
        notes: null,
      })),
    }
    const prompts: string[] = []
    await answerWith(page, (body) => {
      prompts.push(body)
      return isCoach(body)
        ? coachAnswer({
            reply: 'Here are the climbing essentials.',
            addExercises: [{ sports: ['Climbing'], level: 'beginner', size: 'essentials', equipment: '', notes: '' }],
          })
        : proposal
    })
    await page.goto('./')
    await page.getByRole('button', { name: 'Start empty' }).click()
    await connectMockModel(page)

    await page.goto('./#/exercises')
    const coach = await openCoach(page)
    await coach.getByLabel('Message the coach…').fill('The climbing essentials, please')
    await coach.getByRole('button', { name: 'Send' }).click()
    await expect(coach.getByRole('heading', { name: 'Add 3 exercises to your library' })).toBeVisible()
    await accessible(page, 'the coach')
    expect(prompts[1]).toContain('Climbing')
    await coach.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByRole('heading', { name: 'Proposed exercises' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Climbing (new discipline)' })).toBeVisible()
    await accessible(page, 'proposed exercises')
    await page.getByRole('checkbox', { name: 'Add Dead hang' }).uncheck()
    await page.getByRole('button', { name: 'Edit Campus board' }).click()
    await page.getByLabel('Name').fill('Campus board ladders')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Add 2 exercises' }).click()

    await expect(page.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Climbing.*2 exercises/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Campus board ladders/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Hangboard repeaters/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Dead hang/ })).toHaveCount(0)
  })
})

test('once loaded, the app opens offline', async ({ page, context }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  // The service worker precaches the shell on first visit.
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller)
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))
    return reg.active?.state
  })
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  await page.goto('./#/progress')
  await expect(page.getByRole('heading', { name: 'Progress' })).toBeVisible()
  await context.setOffline(false)
})

test('Settings checks for a new version: up to date online, could not check offline', async ({ page, context }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Start empty' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  // The build being served is the one the service worker holds: nothing newer to find.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller)
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))
  })
  await page.goto('./#/settings')
  const about = page.getByRole('region', { name: 'About' })
  await expect(about.getByText(/^Version /)).toBeVisible()
  await about.getByRole('button', { name: 'Check for updates' }).click()
  await expect(about.getByRole('status')).toHaveText('Cadence is up to date')
  await expect(about.getByRole('button', { name: 'Check for updates' })).toBeEnabled()
  await accessible(page, 'settings, up to date')

  await context.setOffline(true)
  await about.getByRole('button', { name: 'Check for updates' }).click()
  await expect(about.getByRole('status')).toHaveText('Could not check. Try again once online.')
  await context.setOffline(false)
})

test('a change the browser refuses to store is reported, and the app keeps working', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Cadence' })).toBeVisible()
  // The storage quota can be full (at the old address, many sites shared one).
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    }
  })
  await page.getByRole('checkbox', { name: /^Gym/ }).check()
  await page.getByRole('button', { name: 'Start with the demo' }).click()
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
  await expect(page.getByText(/^Storage for this site is full/)).toBeVisible()
})
