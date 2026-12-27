// Run from the worktree root on Windows against an extracted preview. No real profiles.
import { chromium, expect } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

if (process.platform !== 'win32' || process.argv.length !== 4) {
  throw new Error('Usage: node ui/personal-e2e/check.mjs EXTRACTED_PACKAGE EXTERNAL_TEST_PARENT')
}
const bundle = resolve(process.argv[2])
const parent = resolve(process.argv[3])
for (let dir = parent; dir !== dirname(dir); dir = dirname(dir)) {
  if (existsSync(join(dir, '.git'))) throw new Error('Choose an external test directory')
}
const origin = 'http://127.0.0.23:18723'
const runtime = join(bundle, 'runtime')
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

function control(action) {
  const result = spawnSync(join(runtime, 'python', 'python.exe'),
    ['-IB', join(runtime, 'controller.py'), action, home], { env, windowsHide: true, stdio: 'pipe' })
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

async function login(page) {
  const cfg = config()
  if (cfg.demo !== false || cfg.port !== 18723 || cfg.db_port !== 55723 ||
      cfg.bundle !== join(runtime, 'web') || new URL(page.url()).origin !== origin) {
    throw new Error('Refusing unexpected deployment')
  }
  await expect(page.getByRole('heading', { name: '登录个人空间' })).toBeVisible(wait)
  // Keep synthetic credentials out of reports, screenshot frames and action descriptions.
  await page.evaluate(([email, pass]) => {
    for (const [field, value] of [['username', email], ['current-password', pass]]) {
      const box = document.querySelector('input[autocomplete="' + field + '"]')
      box.value = value
      box.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }, [cfg.email, cfg.root_password])
  await button(page, '登录').click()
  await expect(view(page)).toBeVisible(wait)
}

async function createCage(page, label) {
  await button(page, '新增笼位').click()
  const modal = page.getByRole('dialog').last()
  const fields = modal.locator('input')
  for (const [i, value] of [label, '合成测试区', 'R1'].entries()) await fields.nth(i).fill(value)
  await button(modal, '创建笼位').click()
  await expect(rows(page).filter({ hasText: label })).toBeVisible(wait)
}

const animalCode = 'PERSONAL-003'
const file = { name: 'personal-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic MuriArc record\n') }

async function openAnimal(page) {
  await page.locator('.table-wrap, .mobile-list').getByText(animalCode, { exact: true }).click()
  const drawer = page.locator('.n-drawer')
  await expect(drawer.getByText(animalCode, { exact: true })).toBeVisible(wait)
  return drawer
}

async function addRecord(page) {
  await page.goto(origin + '/#/animals')
  await button(page, '新增小鼠').click()
  const modal = page.locator('.registration-dialog')
  await modal.getByPlaceholder('例如 M-26001').fill(animalCode)
  await modal.getByPlaceholder('例如 C57BL/6J').fill('合成品系')
  await button(modal, '登记小鼠').click()
  await expect(modal).toBeHidden(wait)
  const drawer = await openAnimal(page)
  await drawer.locator('.n-tabs-tab').filter({ hasText: '附件' }).click()
  await expect(button(drawer, '上传附件')).toBeEnabled(wait)
  await page.locator('input.visually-hidden[type=file]').setInputFiles(file)
  await expect(drawer.locator('.attachment-row')).toContainText(file.name, wait)
}

async function readRecord(page) {
  await page.goto(origin + '/#/animals')
  const drawer = await openAnimal(page)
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
  await expect(client.getByRole('heading', { name: '登录个人空间' })).toBeVisible(wait)
  await capture(client, 'desktop-sign-in')
  browser = await chromium.launch()
  const web = await browser.newPage({ viewport: { width: 375, height: 812 } })
  web.setDefaultTimeout(15000)
  await web.goto(origin)
  await expect(web.getByRole('heading', { name: '登录个人空间' })).toBeVisible(wait)
  await capture(web, 'browser-sign-in')
  await web.setViewportSize({ width: 1280, height: 828 })
  await login(client)
  await login(web)
  const desktopCookies = await client.context().cookies(origin)
  const browserCookies = await web.context().cookies(origin)
  const session = desktopCookies.find(c => c.httpOnly && c.sameSite === 'Strict')
  if (!session || !browserCookies.some(c => c.name === session.name && c.httpOnly &&
      c.sameSite === 'Strict' && c.domain === '127.0.0.23' && c.value !== session.value)) {
    throw new Error('Sessions are not independent')
  }
  await expect(rows(client)).toHaveCount(0)
  await createCage(client, 'DESK-001')
  await web.reload()
  await expect(rows(web).filter({ hasText: 'DESK-001' })).toBeVisible(wait)
  await createCage(web, 'WEB-002')
  await client.reload()
  await expect(rows(client).filter({ hasText: 'WEB-002' })).toBeVisible(wait)
  await capture(client, 'desktop-shared')
  await capture(web, 'browser-shared')
  console.log('PASS two separate sign-ins, empty initial workspace, desktop to browser and browser to desktop')
  await addRecord(client)
  await readRecord(web)
  console.log('PASS desktop animal record, browser audit and identical attachment bytes')
  await closeDesktop()
  control('check')
  await web.reload()
  await expect(rows(web)).toHaveCount(2, wait)
  await expect(web.locator('.unassigned-card')).toContainText(animalCode, wait)
  console.log('PASS closing the desktop leaves the browser working')
  control('stop')
  if (await fetch(origin + '/readyz').catch(() => null)) throw new Error('Server still running')
  control('start')
  if (serverId() === first || config().user_id !== owner) throw new Error('Unexpected restart identity')
  await web.reload()
  await expect(rows(web)).toHaveCount(2, wait)
  await expect(rows(web).filter({ hasText: 'DESK-001' })).toBeVisible()
  await expect(rows(web).filter({ hasText: 'WEB-002' })).toBeVisible()
  await expect(web.locator('.unassigned-card')).toContainText(animalCode, wait)
  await readRecord(web)
  console.log('PASS full restart and readback from the same personal database')
} finally {
  await closeDesktop()
  if (browser) await browser.close()
  if (existsSync(join(home, 'config.json'))) control('stop')
}
