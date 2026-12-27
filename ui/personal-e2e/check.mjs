// Run from the worktree root on Windows against an extracted preview. No real profiles.
import { chromium, expect } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

if (process.platform !== 'win32' || process.argv.length !== 5) {
  throw new Error('Use scripts/check_personal_windows.py with a new test directory')
}
const bundle = resolve(process.argv[2])
const parent = resolve(process.argv[3])
for (let dir = parent; dir !== dirname(dir); dir = dirname(dir)) {
  if (existsSync(join(dir, '.git'))) throw new Error('Choose an external test directory')
}
const origin = 'http://127.0.0.23:18723'
let runtime = join(bundle, 'runtime')
const replacement = join(resolve(process.argv[4]), 'runtime')
const app = join(bundle, 'MuriArc.Test.exe')
const home = join(mkdtempSync(join(parent, 'personal-')), '个人 测试')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(MURIARC|PG|WEBVIEW2|PWDEBUG|RUST_LOG|DEBUG)/i.test(key)))
const config = () => JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
const serverId = () => JSON.parse(readFileSync(join(home, 'instance.json'), 'utf8')).id
const button = (page, name) => page.getByRole('button', { name, exact: true })
// Skip loading placeholders and the separate group for animals without a cage.
const rows = page => page.locator('article.cage-card:not(.unassigned-card)')
const view = page => page.getByRole('heading', { name: '笼位视图' })
const wait = { timeout: 15000 }
let desktop
let embedded
let browser

function control(action, source = runtime) {
  const result = spawnSync(join(source, 'python', 'python.exe'),
    ['-IB', join(source, 'controller.py'), action, home], { env, windowsHide: true, stdio: 'pipe' })
  if (result.status !== 0) throw new Error('Controller ' + action + ' failed (' + result.status + ')')
}

async function launchDesktop() {
  // Only the child WebView in this disposable profile enables debugging.
  const probe = createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  desktop = spawn(app, ['--home=' + home], {
    cwd: bundle, windowsHide: true, stdio: 'ignore',
    env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port },
  })
  const until = Date.now() + 120000
  while (Date.now() < until) {
    if (desktop.exitCode !== null) throw new Error('Desktop exited before opening the local UI')
    const available = await fetch('http://127.0.0.1:' + port + '/json/list', {
      signal: AbortSignal.timeout(600),
    }).catch(() => null)
    if (available?.ok && (await available.json()).some(t => t.url.startsWith(origin + '/'))) {
      embedded = await chromium.connectOverCDP('http://127.0.0.1:' + port)
      const page = embedded.contexts()[0].pages().find(p => p.url().startsWith(origin + '/'))
      if (!page) throw new Error('No matching WebView2 tab')
      return page
    }
    await delay(500)
  }
  throw new Error('Personal desktop did not open its WebView2 window')
}

async function expectOpen(page) {
  const cfg = config()
  if (cfg.demo !== false || cfg.port !== 18723 || cfg.db_port !== 55723 ||
      cfg.bundle !== join(runtime, 'web') || new URL(page.url()).origin !== origin) {
    throw new Error('Unexpected personal deployment')
  }
  await expect(view(page)).toBeVisible(wait)
  await expect(page.locator('input[autocomplete="current-password"]')).toHaveCount(0)
  await expect(page.locator('.personal-sync')).toHaveAttribute('data-state', 'live', wait)
  await page.evaluate(() => { window.sameDocument = true })
}

async function seen(page, receiver, label, since) {
  await expect(rows(page).filter({ hasText: label })).toBeVisible({ timeout: 4000 })
  expect(await page.evaluate(() => window.sameDocument)).toBe(true)
  console.log('PASS live save to ' + receiver + ' in ' + (Date.now() - since) + ' ms including submit')
}

async function createCage(page, label) {
  await button(page, '新增笼位').click()
  const modal = page.getByRole('dialog').last()
  const fields = modal.locator('input')
  for (const [i, value] of [label, '合成测试区', 'R1'].entries()) await fields.nth(i).fill(value)
  const started = Date.now()
  await button(modal, '创建笼位').click()
  await expect(rows(page).filter({ hasText: label })).toBeVisible(wait)
  return started
}

const animalCode = 'PERSONAL-003'
const file = { name: 'personal-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic MuriArc record\n') }

async function openAnimal(page) {
  await page.locator('.table-wrap, .mobile-list').getByText(animalCode, { exact: true }).click()
  const drawer = page.locator('.n-drawer')
  await expect(drawer.getByText(animalCode, { exact: true })).toBeVisible(wait)
  return drawer
}

async function addRecord(page, receiver) {
  await receiver.goto(origin + '/#/animals')
  await expect(button(receiver, '新增小鼠')).toBeVisible(wait)
  await page.goto(origin + '/#/animals')
  await button(page, '新增小鼠').click()
  const modal = page.locator('.registration-dialog')
  await modal.getByPlaceholder('例如 M-26001').fill(animalCode)
  await modal.getByPlaceholder('例如 C57BL/6J').fill('合成品系')
  await button(modal, '登记小鼠').click()
  await expect(modal).toBeHidden(wait)
  const other = await openAnimal(receiver)
  await other.locator('.n-tabs-tab').filter({ hasText: '附件' }).click()
  const drawer = await openAnimal(page)
  await drawer.locator('.n-tabs-tab').filter({ hasText: '附件' }).click()
  await expect(button(drawer, '上传附件')).toBeEnabled(wait)
  await page.locator('input.visually-hidden[type=file]').setInputFiles(file)
  await expect(drawer.locator('.attachment-row')).toContainText(file.name, wait)
  await expect(other.locator('.attachment-row')).toContainText(file.name, { timeout: 4000 })
  expect(await receiver.evaluate(() => window.sameDocument)).toBe(true)
  console.log('PASS new animal and attachment pushed into open browser drawer')
}

async function readRecord(page, alreadyOpen = false) {
  if (!alreadyOpen) await page.goto(origin + '/#/animals')
  const drawer = alreadyOpen ? page.locator('.n-drawer') : await openAnimal(page)
  await drawer.locator('.n-tabs-tab').filter({ hasText: '审计' }).click()
  await expect(drawer.locator('.audit-list article').first()).toContainText(/revision \d+/, wait)
  await drawer.locator('.n-tabs-tab').filter({ hasText: '附件' }).click()
  const row = drawer.locator('.attachment-row').filter({ hasText: file.name })
  const saved = page.waitForEvent('download', wait)
  await button(row, '下载').click()
  const download = await saved
  expect(download.suggestedFilename()).toBe(file.name)
  expect(readFileSync(await download.path()).equals(file.buffer)).toBe(true)
  await page.goto(origin + '/#/cages')
}

async function capture(page, file) {
  await page.locator('.n-message').first().waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: join(dirname(home), file + '.png'), animations: 'disabled' })
}

async function verifyExperiments(web, desktopPage) {
  await Promise.all([web, desktopPage].map(p => p.goto(origin + '/#/experiments')))
  await expect(button(desktopPage, '创建实验')).toBeVisible(wait)
  const dialog = web.getByRole('dialog').last()
  const field = name => dialog.locator('.n-form-item')
    .filter({ has: web.locator('.n-form-item-label').filter({ hasText: name }) }).first().locator('input').first()
  await button(web, '创建实验').click()
  await button(dialog, '新建项目').click()
  await field('项目名称').fill('个人同步测试')
  await button(dialog, '创建项目').click()
  await expect(desktopPage.getByTestId('project-switcher')).toBeAttached({ timeout: 5000 })
  await button(dialog, '新建模板').click()
  await field('模板名称').fill('合成记录模板')
  await button(dialog, '创建并发布').click()
  await field('实验名称').fill('双窗口实验')
  await button(dialog, '创建实验').click()
  await expect(web.getByRole('heading', { name: '双窗口实验' })).toBeVisible(wait)
  await expect(desktopPage.locator('.experiment-card').filter({ hasText: '双窗口实验' })).toBeVisible({ timeout: 5000 })
  expect(await desktopPage.evaluate(() => window.sameDocument)).toBe(true)
  await capture(desktopPage, 'desktop-experiment')
  await web.goto(origin + '/#/cages')
  console.log('PASS browser project and experiment reached the desktop list without navigating or reloading it')
}

async function closeDesktop() {
  if (embedded) await embedded.close().catch(() => {})
  if (desktop && desktop.exitCode === null && desktop.signalCode === null) {
    const exited = new Promise(resolve => desktop.once('exit', resolve))
    desktop.kill()
    await exited
  }
  embedded = undefined
  desktop = undefined
}

console.log('Test directory:', dirname(home))
try {
  const client = await launchDesktop()
  client.setDefaultTimeout(15000)
  console.log('PASS test window opened the packaged local UI in WebView2')
  control('check')
  const first = serverId()
  const owner = config().user_id
  control('start')
  expect(serverId()).toBe(first)
  await expectOpen(client)
  await capture(client, 'desktop-open')
  browser = await chromium.launch()
  const web = await browser.newPage({ viewport: { width: 1280, height: 828 } })
  web.setDefaultTimeout(15000)
  await web.goto(origin)
  await expectOpen(web)
  await capture(web, 'browser-open')
  console.log('PASS both windows enter without credentials')
  const desktopCookies = await client.context().cookies(origin)
  const browserCookies = await web.context().cookies(origin)
  const session = desktopCookies.find(c => c.httpOnly && c.sameSite === 'Strict')
  if (!session || !browserCookies.some(c => c.name === session.name && c.httpOnly &&
      c.sameSite === 'Strict' && c.domain === '127.0.0.23' && c.value !== session.value)) {
    throw new Error('Sessions are not independent')
  }
  await expect(rows(client)).toHaveCount(0)
  await button(web, '新增笼位').click()
  const modal = web.getByRole('dialog').last()
  const unsaved = modal.locator('input').first()
  await unsaved.fill('UNSAVED')
  const route = () => JSON.parse(readFileSync(join(home, 'instance.json'), 'utf8'))
  const entry = route().entry.id
  control('update', replacement)
  runtime = replacement
  if (route().entry.id !== entry || first === serverId()) throw new Error('Expected a live switch')
  control('check')
  await delay(2000)
  for (const page of [client, web]) {
    await expect(page.locator('.personal-sync')).toHaveAttribute('data-state', 'live', wait)
    expect(await page.evaluate(() => window.sameDocument)).toBe(true)
  }
  await expect(unsaved).toHaveValue('UNSAVED')
  console.log('PASS update kept both documents, the listener and the open draft, with sync online')
  await seen(web, 'browser', 'DESK-001', await createCage(client, 'DESK-001'))
  await expect(unsaved).toHaveValue('UNSAVED')
  await button(modal, '取消').click()
  await expect(modal).toBeHidden(wait)
  console.log('PASS remote save preserved an unsaved form')
  await seen(client, 'desktop', 'WEB-002', await createCage(web, 'WEB-002'))
  await capture(client, 'desktop-shared')
  await capture(web, 'browser-shared')
  console.log('PASS isolated automatic sessions and two-way updates without reload')
  await addRecord(client, web)
  await readRecord(web, true)
  console.log('PASS desktop animal record, browser audit and identical attachment bytes')
  await verifyExperiments(web, client)
  await closeDesktop()
  control('check')
  await expect(rows(web)).toHaveCount(2, wait)
  await expect(web.locator('.unassigned-card')).toContainText(animalCode, wait)
  console.log('PASS closing the desktop leaves the browser working')
  control('stop')
  if (await fetch(origin + '/readyz').catch(() => null)) throw new Error('Server still running')
  control('start')
  if (serverId() === first || config().user_id !== owner) throw new Error('Unexpected restart identity')
  await expect(web.locator('.personal-sync')).toHaveAttribute('data-state', 'live', wait)
  expect(await web.evaluate(() => window.sameDocument)).toBe(true)
  await expect(rows(web)).toHaveCount(2, wait)
  await expect(rows(web).filter({ hasText: 'DESK-001' })).toBeVisible()
  await expect(rows(web).filter({ hasText: 'WEB-002' })).toBeVisible()
  await expect(web.locator('.unassigned-card')).toContainText(animalCode, wait)
  await readRecord(web)
  const nextClient = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  await nextClient.goto(origin)
  await expectOpen(nextClient)
  await seen(web, 'reconnected browser', 'RESTART-004', await createCage(nextClient, 'RESTART-004'))
  const denied = await web.evaluate(async () =>
    (await fetch('/api/v1/cages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status)
  expect(denied).toBe(403)
  console.log('PASS live sync resumed after restart and a write without CSRF was rejected')
  console.log('PASS full restart and readback from the same personal database')
} finally {
  await closeDesktop()
  if (browser) await browser.close()
  if (existsSync(join(home, 'config.json'))) {
    control('stop', config().bundle === join(replacement, 'web') ? replacement : join(bundle, 'runtime'))
  }
}
