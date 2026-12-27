// Started only by scripts/check_native_update.py with a new synthetic home.
import { chromium, expect } from '@playwright/test'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const [python, testRoot, bundle] = process.argv.slice(2)
const home = join(testRoot, 'data')
const read = name => JSON.parse(readFileSync(join(home, name + '.json'), 'utf8'))
const cfg = read('config')
const initial = read('instance')
const generation = read('generation/deployment-generation')
if (resolve(cfg.bundle) !== resolve(testRoot, 'earlier') || !initial.entry || cfg.demo
    || cfg.email !== 'owner@muriarc.invalid') throw new Error('Expected synthetic update fixture')
const origin = 'http://127.0.0.1:' + cfg.port
const control = action => promisify(execFile)(python, ['-B', join(bundle, 'native_web.py'), action, '--home', home],
  { windowsHide: true, timeout: 120000 })
const browser = await chromium.launch()
let pending
try {
  const page = await browser.newPage()
  const entry = await page.goto(origin)
  if (!(await entry.text()).includes('earlier preview')) throw new Error('Wrong initial page')
  await page.getByPlaceholder('name@example.org').waitFor()
  await page.evaluate(([email, password]) => {
    for (const [type, text] of [['username', email], ['current-password', password]]) {
      const input = document.querySelector('input[autocomplete="' + type + '"]')
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }, [cfg.email, cfg.root_password])
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '新增笼位' }).click()
  const dialog = page.getByRole('dialog')
  const code = 'CAGE-LIVE-01'
  await dialog.locator('input').nth(0).fill(code)
  await dialog.locator('input').nth(1).fill('SPF')
  await dialog.locator('input').nth(2).fill('R1')

  // Start a real POST on the old worker, hold its body through the switch,
  // and check that it was committed exactly once. No secrets in test output.
  const csrf = (await (await page.request.get(origin + '/api/v1/auth/csrf')).json()).data.csrf_token
  const cookie = (await page.context().cookies(origin)).map(c => c.name + '=' + c.value).join('; ')
  const body = JSON.stringify({ name: 'LIVE-POST' })
  const response = new Promise(resolve => {
    pending = request(origin + '/api/v1/projects', { method: 'POST', agent: false, headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
      'X-CSRF-Token': csrf, Cookie: cookie,
    } }, result => {
      result.resume()
      result.on('end', () => resolve(result.statusCode))
    })
    pending.on('error', () => resolve(0))
    pending.setTimeout(30000, () => pending.destroy())
    pending.write(body.slice(0, 3))
  })
  await delay(200)
  let done = false
  let reads = 0
  const switching = control('update').finally(() => { done = true })
  const polling = async () => {
    do {
      const res = await page.request.get(origin + '/api/v1/projects',
        { headers: { Connection: 'close' }, maxRetries: 0, timeout: 5000 })
      if (res.status() !== 200) throw new Error('Authenticated read interrupted')
      reads++
      await delay(25)
    } while (!done)
  }
  await Promise.all([switching, polling()])
  const current = read('instance')
  if (current.entry.id !== initial.entry.id || current.id === initial.id || reads < 2) {
    throw new Error('No live handover observed')
  }
  await delay(1600)
  pending.end(body.slice(3))
  expect(await response).toBe(201)
  const list = await page.request.get(origin + '/api/v1/projects')
  expect((await list.json()).data.filter(p => p.name === 'LIVE-POST')).toHaveLength(1)
  console.log('PASS uninterrupted authenticated reads', reads, 'and one in-flight POST committed once')
  await expect(dialog.locator('input').nth(0)).toHaveValue(code)
  await dialog.getByRole('button', { name: '创建笼位' }).click()
  const cage = page.locator('.cage-card').filter({ hasText: code })
  await expect(cage).toBeVisible()
  const oldAsset = await page.request.get(origin + '/assets/earlier-chunk.js')
  expect(await oldAsset.text()).toBe('export default 41')
  const updated = await page.reload()
  expect((await updated.text()).includes('earlier preview')).toBe(false)
  await expect(cage).toBeVisible()
  console.log('PASS original draft submitted with original session, old chunk readable and new entry loaded')
  await control('stop')
  await control('start')
  await page.reload()
  await expect(cage).toBeVisible()
  if (read('generation/deployment-generation').generation_id !== generation.generation_id
      || read('config').lab_id !== cfg.lab_id) throw new Error('Unexpected data generation')
  console.log('PASS full restart kept the session, database generation and cage')
} finally {
  pending?.destroy()
  await browser.close()
}
