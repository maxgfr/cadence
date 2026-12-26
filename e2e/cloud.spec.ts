import AxeBuilder from '@axe-core/playwright'
import { type BrowserContext, expect, type Page, test } from '@playwright/test'

/** A private GitHub repository holding one file, as the API answers, shared by the devices of a test. */
function github() {
  let file: { sha: string; content: string } | undefined
  const state = { commits: 0, token: 'github_pat_test', private: true, bodies: [] as string[] }
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization' }
  const serve = (context: BrowserContext) =>
    context.route('https://api.github.com/**', async (route) => {
      const request = route.request()
      const reply = (status: number, json: unknown) => route.fulfill({ status, json, headers: cors })
      if (request.headers().authorization !== `Bearer ${state.token}`) return reply(401, { message: 'Bad credentials' })
      if (new URL(request.url()).pathname === '/repos/me/data') {
        return reply(200, { private: state.private, permissions: { push: true } })
      }
      if (request.method() === 'GET') {
        return file ? reply(200, { type: 'file', encoding: 'base64', ...file }) : reply(404, { message: 'Not Found' })
      }
      const sent = request.postDataJSON() as { content: string; sha?: string }
      if (sent.sha !== file?.sha) return reply(409, { message: 'does not match' })
      state.commits++
      state.bodies.push(Buffer.from(sent.content, 'base64').toString('latin1'))
      file = { sha: `sha${state.commits}`, content: sent.content }
      return reply(200, {})
    })
  return { state, serve }
}

async function start(page: Page, sport?: RegExp) {
  await page.goto('./')
  if (sport) await page.getByRole('checkbox', { name: sport }).check()
  await page.getByRole('button', { name: sport ? 'Start with the demo' : /^Start/ }).click()
  await expect(page.getByRole('navigation').first()).toBeVisible()
}

/** Fills the form for the repository of `github()`; `key`: the one of the first device. Returns the key used. */
async function connect(page: Page, key?: string, token = 'github_pat_test') {
  await page.goto('./#/settings/cloud')
  await page.getByLabel('Private repository').fill('me/data')
  await page.getByLabel('Access token').fill(token)
  if (key) await page.getByLabel('Encryption key').fill(key)
  const used = await page.getByLabel('Encryption key').inputValue()
  await page.getByRole('button', { name: 'Save and sync' }).click()
  return used
}
const connected = (page: Page) => expect(page.getByText('Connected to GitHub')).toBeVisible()

test('two devices that never meet share their data through a private repository', async ({
  page: pc,
  context,
  browser,
}, info) => {
  const repo = github()
  await repo.serve(context)
  const other = await browser.newContext({ baseURL: info.project.use.baseURL })
  await repo.serve(other)
  const phone = await other.newPage()

  await start(pc, /^Gym/)
  const key = await connect(pc)
  expect(key).toMatch(/^[\w-]{43}$/)
  await connected(pc)
  await expect(pc.getByText(/^Last synced/)).toBeVisible()
  await start(phone, /^Swimming/)

  // Another key: the file is not touched, and nothing is stored here.
  await connect(phone, 'A'.repeat(43))
  await expect(phone.getByRole('alert')).toContainText('encrypted with another key')
  expect(repo.state.commits).toBe(1)
  await phone.reload()
  await connect(phone, key)
  await connected(phone)
  await phone.goto('./#/exercises')
  await expect(phone.getByRole('button', { name: /^Back squat/ })).toBeVisible()

  // The first device takes it when it opens, by itself.
  await pc.goto('./#/exercises')
  await pc.reload()
  await expect(pc.getByRole('button', { name: /^Freestyle|^Free/ }).first()).toBeVisible()

  // Nothing readable, credentials included, went to the storage.
  for (const body of repo.state.bodies) expect(body).not.toMatch(/Back squat|github_pat|cadence-sync/)
  // Once both hold the same, opening the app writes nothing.
  const commits = repo.state.commits
  await pc.goto('./#/settings/cloud')
  await pc.getByRole('button', { name: 'Sync now' }).click()
  await expect(pc.getByText('Up to date')).toBeVisible()
  expect(repo.state.commits).toBe(commits)
  await other.close()
})

test('a change goes by itself, not while a session is being logged', async ({ page, context }) => {
  const repo = github()
  await repo.serve(context)
  await start(page, /^Gym/)
  await connect(page)
  await connected(page)
  await page.clock.install()
  const commits = repo.state.commits
  await page.goto('./#/settings')
  await page.getByRole('radio', { name: 'Dark' }).check()
  await page.clock.runFor(11_000)
  await expect.poll(() => repo.state.commits).toBe(commits + 1)

  // A session is started and stays open: it goes once it is left.
  await page.goto('./#/')
  await page
    .getByRole('region', { name: 'Beginner full body' })
    .getByRole('button', { name: /^Full body A/ })
    .first()
    .click()
  await expect(page).toHaveURL(/#\/log\//)
  await page.clock.runFor(60_000)
  expect(repo.state.commits).toBe(commits + 1)
  await page.goto('./#/exercises')
  await expect.poll(() => repo.state.commits).toBe(commits + 2)
})

test('erasing turns automatic syncing off, and undo turns it on again', async ({ page, context }) => {
  const repo = github()
  await repo.serve(context)
  await start(page, /^Gym/)
  await connect(page)
  await connected(page)
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /^Erase all/ }).click()
  await expect(page.getByText(/The file on your cloud keeps your data/)).toBeVisible()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()
  await page.goto('./#/settings/cloud')
  await expect(page.getByRole('radio', { name: 'When I ask' })).toBeChecked()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('radio', { name: 'Automatically' })).toBeChecked()

  // Without undo, opening the app does not bring the data back.
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /^Erase all/ }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()
  await page.reload()
  await page.goto('./#/exercises')
  await expect(page.getByRole('button', { name: /^Back squat/ })).toHaveCount(0)
  // Asked for, it does.
  await page.goto('./#/settings/cloud')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect(page.getByText('Up to date')).toBeVisible()
  await page.goto('./#/exercises')
  await expect(page.getByRole('button', { name: /^Back squat/ })).toBeVisible()
})

test('a tab opened before the data was erased in another does not bring it back', async ({ page, context }) => {
  const repo = github()
  await repo.serve(context)
  await start(page, /^Gym/)
  await connect(page)
  await connected(page)
  const second = await context.newPage()
  await second.clock.install()
  await second.goto('./#/exercises')
  await expect(second.getByRole('button', { name: /^Back squat/ })).toBeVisible()
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /^Erase all/ }).click()
  await page.getByRole('button', { name: 'Erase everything' }).click()
  await expect(page.getByText('All training data erased')).toBeVisible()
  // The other tab sees the erasing as a change like any other, and would sync after it.
  await expect
    .poll(async () => {
      await second.clock.runFor(100)
      return second.getByRole('button', { name: /^Back squat/ }).count()
    })
    .toBe(0)
  await second.clock.runFor(11_000)
  await second.goto('./#/settings/cloud')
  await expect(second.getByRole('radio', { name: 'When I ask' })).toBeChecked()
  await page.reload()
  await page.goto('./#/exercises')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Back squat/ })).toHaveCount(0)
})

test('what is refused says why, and keeps nothing', async ({ page, context }) => {
  const repo = github()
  await repo.serve(context)
  await start(page)
  await page.goto('./#/settings/cloud')
  await page.getByRole('button', { name: 'Save and sync' }).click()
  await expect(page.getByText('Enter the repository as owner/name.')).toBeVisible()
  await connect(page, undefined, 'wrong')
  await expect(page.getByRole('alert')).toContainText('credentials were refused')
  repo.state.private = false
  await connect(page)
  await expect(page.getByRole('alert')).toContainText('This repository is public')
  await page.reload()
  await expect(page.getByLabel('Private repository')).toHaveValue('')
  expect(repo.state.commits).toBe(0)
})

test('an S3 bucket works too, and turning off forgets the credentials', async ({ page, context }) => {
  let etag = 0
  let body: Buffer | null = null
  await context.route('https://s3.example.com/**', async (route) => {
    const request = route.request()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*, authorization',
      'access-control-allow-methods': 'GET, PUT',
      'access-control-expose-headers': 'ETag',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const sent = request.headers()
    if (!sent.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=AK/'))
      return route.fulfill({ status: 403, headers })
    if (request.method() === 'GET') {
      return body
        ? route.fulfill({ status: 200, body, headers: { ...headers, etag: `"${etag}"` } })
        : route.fulfill({ status: 404, body: '<Code>NoSuchKey</Code>', headers })
    }
    const right = body ? sent['if-match'] === `"${etag}"` : sent['if-none-match'] === '*'
    if (!right) return route.fulfill({ status: 412, headers })
    body = request.postDataBuffer()
    etag++
    return route.fulfill({ status: 200, headers: { ...headers, etag: `"${etag}"` } })
  })
  await start(page, /^Gym/)
  await page.goto('./#/settings/cloud')
  await page.getByRole('radio', { name: 'S3' }).check()
  await expect(page.getByText(/"AllowedOrigins"/)).toBeVisible()
  await page.getByLabel('Endpoint').fill('https://s3.example.com')
  await page.getByLabel('Region').fill('auto')
  await page.getByLabel('Bucket').fill('training')
  await page.getByLabel('Access key ID').fill('AK')
  await page.getByLabel('Secret access key').fill('SK')
  await page.getByRole('button', { name: 'Save and sync' }).click()
  await expect(page.getByText('Connected to S3')).toBeVisible()
  // Written, then written again as it is, to see that the storage takes back the version it gave.
  expect(etag).toBe(2)
  await page.goto('./#/settings')
  await page.getByRole('radio', { name: 'Dark' }).check()
  await page.goto('./#/settings/cloud')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(() => etag).toBe(3)
  await page.getByRole('button', { name: 'Turn off on this device' }).click()
  await expect(page.getByLabel('Private repository')).toHaveValue('')
  await page.reload()
  await expect(page.getByLabel('Private repository')).toBeVisible()
})

for (const language of ['en', 'fr', 'de'] as const) {
  test(`the cloud screen is accessible and fits, in ${language}`, async ({ page, context }) => {
    const repo = github()
    await repo.serve(context)
    await start(page)
    await connect(page)
    await connected(page)
    await page.goto('./#/settings')
    await page.locator('select').first().selectOption(language)
    const check = async () => {
      // Colours are read once nothing fades in any more.
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((x) => x.finished.catch(() => undefined))).then(() => undefined),
      )
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0)
    }
    await page.goto('./#/settings/cloud')
    await expect(page.getByRole('radio')).toHaveCount(2)
    await check()
    await page.screenshot({ path: test.info().outputPath('on.png'), fullPage: true })
    await page.getByRole('button', { name: /Change the settings|Modifier les réglages|Einstellungen ändern/ }).click()
    await page.getByRole('radio', { name: 'S3' }).check()
    await check()
    await page.screenshot({ path: test.info().outputPath('form.png'), fullPage: true })
  })
}
