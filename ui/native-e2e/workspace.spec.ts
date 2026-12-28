import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { testAssistant } from './assistant'
import { testMembers } from './members'

// Run via scripts/check_native_web.py only. It always creates a new private
// cluster and marks the disposable home before a test process may log in.
const home = process.env.MURIARC_NATIVE_E2E_HOME
const phase = process.env.MURIARC_NATIVE_E2E_PHASE
if (!home || !phase || !['write', 'read', 'workspace', 'assistant', 'mobile', 'standard', 'members'].includes(phase)) {
  throw new Error('Use scripts/check_native_web.py')
}
const standard = phase === 'standard'
const testRoot = home
const marker = JSON.parse(readFileSync(join(testRoot, 'native-e2e.json'), 'utf8'))
const origin = (standard ? 'http://localhost:' : 'http://127.0.0.1:') + marker.port
const screenshotDir = join(testRoot, 'screens')
const project = '验收项目 ' + marker.id
const experiment = '体重追踪 ' + marker.id
const cage = 'C-' + marker.id.toUpperCase()
const code = 'QA-' + marker.id + '-'
const pair = [code + '001', code + '002']
const bulk = [code + '021', code + '022']
const button = (root: Locator | Page, name: string) => root.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog').last()
const group = (root: Locator, label: string) => root.locator('.n-form-item')
  .filter({ has: root.page().locator('.n-form-item-label').filter({ hasText: label }) }).first()

async function option(page: Page, picker: Locator, label: string) {
  await picker.click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: label }).first().click()
}

async function capture(page: Page, name: string) {
  // Transient success toasts must not obscure a control in visual evidence.
  await page.locator('.n-message').first().waitFor({ state: 'hidden', timeout: 8_000 })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: join(screenshotDir, name + '.png'), animations: 'disabled' })
}

async function login(page: Page) {
  const cfg = JSON.parse(readFileSync(join(testRoot, 'config.json'), 'utf8'))
  const expected = standard ? 'standard.operator@muriarc.invalid' : 'owner@muriarc.invalid'
  if (cfg.demo !== standard || cfg.port !== marker.port || cfg.bundle !== marker.bundle || cfg.email !== expected
    || !Number.isInteger(marker.port) || !/^[a-f0-9]{8}$/.test(marker.id)) throw new Error('Wrong synthetic installation')
  const health = await page.request.get(origin + '/api/v1/health', { maxRedirects: 0 })
  expect((await health.json()).service).toBe('muriarc-server')
  expect((await page.request.get(origin + '/api/v1/animals')).status()).toBe(401)
  await page.goto(origin + '/')
  await expect(page.getByRole('heading', { name: '登录实验室' })).toBeVisible()
  if (phase === 'write') {
    await capture(page, 'login-desktop')
    await page.setViewportSize({ width: 375, height: 812 })
    await capture(page, 'login-mobile')
    await page.setViewportSize({ width: 1440, height: 940 })
  }
  if (new URL(page.url()).origin !== origin) throw new Error('Unexpected sign-in host')
  // Keep inputs out of action titles. The Playwright config also disables
  // recordings and automatic failure screenshots for this private instance.
  await page.evaluate(([email, password]) => {
    for (const [type, text] of [['username', email], ['current-password', password]]) {
      const input = document.querySelector<HTMLInputElement>('input[autocomplete="' + type + '"]')
      if (!input) throw new Error('Missing login field')
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }, [cfg.email, cfg.root_password])
  const loggedIn = page.waitForResponse(r => r.url().endsWith('/auth/login'))
  await button(page, '登录').click()
  if (!(await loggedIn).ok()) throw new Error('Synthetic account login failed')
  await expect(page.getByRole('heading', { name: '笼位视图' })).toBeVisible()
}

async function getRows(page: Page, path: string) {
  const response = await page.request.get(origin + '/api/v1' + path, { maxRedirects: 0 })
  if (!response.ok()) throw new Error('Readback failed for ' + path.split('?')[0] + ' ' + response.status())
  return (await response.json()).data as Array<Record<string, any>>
}

async function shortcut(page: Page, query: string) {
  await page.keyboard.press('Control+k')
  const launcher = page.getByRole('combobox', { name: '搜索页面与操作' })
  await launcher.fill(query)
  await launcher.press('Enter')
}

async function createProjectAndExperiment(page: Page) {
  await page.goto(origin + '/#/experiments')
  await button(page, '创建实验').click()
  await button(dialog(page), '新建项目').click()
  await group(dialog(page), '项目名称').locator('input').fill(project)
  await button(dialog(page), '创建项目').click()
  await expect(page.getByText('科研项目已创建')).toBeVisible()
  await button(dialog(page), '新建模板').click()
  await group(dialog(page), '模板名称').locator('input').fill('连续记录 ' + marker.id)
  await dialog(page).getByPlaceholder('body_weight').fill('body_weight')
  await dialog(page).getByPlaceholder('体重', { exact: true }).fill('体重')
  await option(page, group(dialog(page), '字段类型').locator('.n-base-selection'), '数值')
  await dialog(page).getByPlaceholder('例如 g').fill('g')
  await button(dialog(page), '创建并发布').click()
  await expect(page.getByText('模板草稿已配置字段并发布')).toBeVisible()
  await group(dialog(page), '实验名称').locator('input').fill(experiment)
  const date = group(dialog(page), '开始日期').locator('input').first()
  await date.fill('2026-09-17')
  await date.press('Enter')
  await group(dialog(page), '实验名称').locator('input').focus()
  await button(dialog(page), '创建实验').click()
  await expect(page.getByRole('heading', { name: experiment, exact: true })).toBeVisible()
  await expect(page.locator('.workspace-heading')).toContainText('2026-09-17')
  await expect(page.getByTestId('project-switcher')).toBeVisible()
  const projects = await getRows(page, '/projects')
  const created = projects.find(row => row.name === project)
  expect(created).toBeDefined()
  const studies = await getRows(page, '/experiments?project_id=' + created!.id)
  expect(studies.find(row => row.name === experiment)).toMatchObject({
    starts_at: '2026-09-17T00:00:00Z', animal_count: 0, total_steps: 0, groups: [],
  })
}

async function registerAnimals(page: Page) {
  await page.goto(origin + '/#/cages')
  await button(page, '新增笼位').click()
  const fields = dialog(page).locator('input')
  await fields.nth(0).fill(cage)
  await fields.nth(1).fill('验收区')
  await fields.nth(2).fill('R1')
  await button(dialog(page), '创建笼位').click()
  await expect(page.locator('.cage-card').filter({ hasText: cage })).toBeVisible()
  await option(page, page.getByTestId('project-switcher'), project)
  await expect(page.getByTestId('project-switcher')).toContainText(project)
  await shortcut(page, '登记小鼠')
  const modal = page.locator('.registration-dialog')
  await expect(modal).toBeVisible()
  await modal.getByPlaceholder('例如 M-26001').fill(pair[0])
  await modal.getByPlaceholder('例如 C57BL/6J').fill('合成品系')
  await option(page, group(modal, '初始笼位').locator('.n-base-selection'), cage)
  await modal.getByText('同时加入项目', { exact: false }).click()
  await modal.getByText('连续登记', { exact: true }).click()
  const registrationWidth = await modal.evaluate(node => node.getBoundingClientRect().width)
  expect(registrationWidth).toBeLessThan(790)
  await capture(page, 'registration')
  await button(modal, '登记并继续').click()
  await expect(modal.getByPlaceholder('例如 M-26001')).toHaveValue(pair[1])
  await expect(modal.getByPlaceholder('例如 C57BL/6J')).toHaveValue('合成品系')
  await expect(modal).toContainText('1 只')
  await button(modal, '登记并继续').click()
  await expect(modal).toContainText('2 只')
  await button(modal, '结束登记').click()
  await expect(modal).not.toBeVisible()
  for (const id of pair) await expect(page.locator('.table-wrap').getByText(id, { exact: true })).toBeVisible()
}

async function pasteAndConfirm(page: Page) {
  await shortcut(page, '粘贴动物登记表')
  const clipboard = page.locator('#paste-table')
  await button(page, '填入中文表头').click()
  await expect(clipboard).toBeFocused()
  await expect(clipboard).toHaveValue('动物编号\t性别\t出生日期\t品系\t笼位\n')
  await clipboard.fill('动物编号\t性别\n' + bulk[0] + '\t雌性\n' + bulk[1] + '\t雄性')
  await button(page, '校验并预览').click()
  await expect(page.locator('.mapping-preview')).toBeVisible()
  const before = await getRows(page, '/animals')
  expect(before.some(item => bulk.includes(item.display_id))).toBe(false)
  await capture(page, 'paste-preview')
  await button(page, '确认导入').click()
  await expect(page.locator('.created')).toContainText('动物 2')
  const after = await getRows(page, '/animals')
  expect(after.filter(item => bulk.includes(item.display_id))).toHaveLength(2)
  expect(after.find(item => item.display_id === bulk[0])?.sex).toBe('female')
  expect(after.find(item => item.display_id === bulk[1])?.sex).toBe('male')
}

async function worksheet(page: Page) {
  await page.goto(origin + '/#/experiments')
  await page.locator('article').filter({ hasText: experiment }).getByRole('button', { name: '打开实验' }).click()
  const nav = page.getByRole('navigation', { name: '实验工作区导航' })
  await nav.getByText('实验设计').click()
  await button(page, '添加实验组').click()
  await group(dialog(page), '组名').locator('input').fill('观察组')
  await button(dialog(page), '创建').click()
  await expect(page.getByText('实验组已创建')).toBeVisible()
  await nav.getByText('参与动物').click()
  for (const id of pair) {
    await button(page, '纳入动物').click()
    await option(page, group(dialog(page), '动物').locator('.n-base-selection'), id)
    await option(page, group(dialog(page), '实验组').locator('.n-base-selection'), '观察组')
    await button(dialog(page), '确认纳入').click()
    await expect(page.locator('.workspace-section tbody')).toContainText(id)
    await expect(dialog(page)).not.toBeVisible()
  }
  await nav.getByText('追溯').click()
  await button(page, '记录实验事件').click()
  await group(dialog(page), '事件名称').locator('input').fill('第一次记录')
  await button(dialog(page), '保存事件').click()
  await expect(dialog(page)).not.toBeVisible()
  await nav.getByText('数据工作表').click()
  await button(page, '添加数据列').click()
  await dialog(page).getByPlaceholder('body_weight').fill('weight_test')
  await dialog(page).getByPlaceholder('体重', { exact: true }).fill('录入值')
  await option(page, group(dialog(page), '数据类型').locator('.n-base-selection'), '数值')
  await dialog(page).getByPlaceholder('例如 g').fill('g')
  await button(dialog(page), '添加数据列').click()
  await expect(page.locator('.data-cell')).toHaveCount(2)
  await page.locator('.data-cell').first().click()
  const entry = page.locator('.data-entry-dialog')
  await entry.locator('.n-input-number input').fill('23.4')
  await entry.locator('.n-input-number input').blur()
  await button(entry, '保存并录入下一只').click()
  await expect(entry).toContainText(pair[1])
  await expect(entry.locator('.n-input-number input')).toHaveValue('')
  await entry.locator('.n-input-number input').fill('24.1')
  await entry.locator('.n-input-number input').blur()
  await button(entry, '保存数据').click()
  await expect(entry).not.toBeVisible()
  await expect(page.locator('.data-cell.filled')).toHaveCount(2)
  for (const width of [1440, 1024, 768, 375]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 940 })
    const sheet = page.locator('.sheet')
    await expect.poll(async () => sheet.evaluate(node => node.clientWidth)).toBeGreaterThan(Math.min(600, width - 52))
    await expect.poll(async () => sheet.evaluate(node => {
      const id = node.querySelector('tbody .frozen-id')!.getBoundingClientRect()
      const group = node.querySelector('tbody .frozen-group')!.getBoundingClientRect()
      const cell = node.querySelector('.data-cell')!.getBoundingClientRect()
      return id.right <= group.left + 1 && group.right <= cell.left + 1
    })).toBe(true)
    const current = nav.locator('a[aria-current=page]')
    await expect(current).toContainText('数据工作表')
    await expect(current).toBeInViewport({ ratio: 0.99 })
    await capture(page, 'worksheet-' + width)
  }
  await page.setViewportSize({ width: 1440, height: 940 })
  await page.reload()
  await expect(page.locator('.data-cell.filled')).toHaveCount(2)
}

async function pasteMeasurements(page: Page) {
  await shortcut(page, '粘贴实验测量表')
  const table = page.locator('#paste-table')
  await expect(table).toBeDisabled()
  await option(page, page.locator('.import-selection .n-base-selection'), experiment)
  const header = '动物编号\t测量指标\t值类型\t测量值\t单位\t测量时间'
  const entries = pair.map((id, i) => [id, 'body_weight', '数值', String(25 + i), 'g',
    '2026-09-18T10:00:00Z'].join('\t'))
  await table.fill([header, ...entries].join('\n'))
  await table.press('Control+Enter')
  await expect(page.locator('.file-summary')).toContainText('实验测量')
  await expect(page.locator('.preview-experiment')).toContainText(experiment)
  const preview = page.getByRole('region', { name: '已校验的导入数据' })
  await expect(preview.locator('[data-field="animal_display_id"]')).toHaveText(pair)
  await expect(preview.locator('[data-field="value"]')).toHaveText(['25', '26'])
  await expect(preview.locator('[data-field="unit"]')).toHaveText(['g', 'g'])
  await expect(preview.locator('[data-field="measured_at"]').first()).toContainText('2026-09-18T10:00:00')
  await capture(page, 'measurement-preview')
  await page.setViewportSize({ width: 375, height: 812 })
  await preview.evaluate(node => node.scrollIntoView({ block: 'center' }))
  await expect(preview.locator('[data-field="value"]').first()).toBeInViewport({ ratio: 0.99 })
  expect(await preview.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
  await capture(page, 'measurement-mobile')
  await page.setViewportSize({ width: 1440, height: 940 })
  await expect(button(page, '确认导入')).toBeEnabled()
  await button(page, '确认导入').click()
  await expect(page.locator('.created')).toContainText('测量 2')
}

async function readback(page: Page) {
  const projects = await getRows(page, '/projects')
  const pid = projects.find(row => row.name === project)?.id
  expect(pid).toBeTruthy()
  const animals = await getRows(page, '/animals?project_id=' + pid)
  expect(animals.map(row => row.display_id).sort()).toEqual(pair)
  const all = await getRows(page, '/animals')
  expect(all.filter(row => bulk.includes(row.display_id))).toHaveLength(2)
  const occupied = (await getRows(page, '/cages/availability')).find(row => row.code === cage)
  expect(occupied?.occupied).toBe(2)
  expect(animals.every(row => row.current_cage_id === occupied?.id)).toBe(true)
  const studies = await getRows(page, '/experiments?project_id=' + pid)
  const study = studies.find(row => row.name === experiment)
  expect(study).toMatchObject({ animal_count: 2, groups: [{ name: '观察组', count: 2 }], starts_at: '2026-09-17T00:00:00Z' })
  const measurements = await getRows(page, '/measurements?project_id=' + pid + '&experiment_id=' + study!.id)
  expect(measurements).toHaveLength(2)
  for (const [i, code] of pair.entries()) {
    const id = animals.find(row => row.display_id === code)!.id
    expect(measurements.find(row => row.animal_id === id)).toMatchObject({
      status: 'draft', key: 'body_weight', unit: 'g', value: { type: 'number', value: 25 + i },
    })
  }
  const rows = await getRows(page, '/observations/current?limit=500&offset=0&experiment_id=' + study!.id)
  expect(rows.map(row => row.value.value.value).sort()).toEqual([23.4, 24.1])
  for (const index of [0, 1]) {
    const id = animals.find(animal => animal.display_id === pair[index])!.id
    expect(rows.find(row => row.observation.subject_id === id)?.value.value.value).toBe([23.4, 24.1][index])
  }
  await page.goto(origin + '/#/experiments/' + study!.id + '/data')
  await expect(page.locator('.data-cell.filled')).toHaveCount(2)
  await expect(page.locator('.data-grid')).toContainText('24.1')
  await expect(page.locator('.data-grid')).toContainText('23.4')
}

async function lookup(page: Page) {
  await page.goto(origin + '/#/experiments')
  const search = page.getByRole('combobox', { name: '搜索页面与操作' })
  await page.getByRole('button', { name: '查找页面与操作' }).click()
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false)
  const duration = await page.getByRole('dialog', { name: '快速导航' }).evaluate(node =>
    Number.parseFloat(getComputedStyle(node).animationDuration))
  expect(duration).toBeGreaterThan(0.1)
  await search.fill('@' + pair[1])
  await expect(page.getByRole('option').filter({ hasText: pair[1] })).toHaveCount(1)
  await capture(page, 'animal-lookup')
  const reads: string[] = []
  const observe = (request: { url(): string }) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1/')) reads.push(path.slice(8))
  }
  page.on('request', observe)
  try {
    await search.press('Enter')
    await expect(page.locator('.n-drawer')).toContainText(pair[1])
    await expect(page.locator('.n-drawer .detail-summary')).toContainText(cage)
    await expect(page.locator('.n-drawer')).toContainText('时间线')
    await expect(page.locator('.latest-weight')).toContainText('26 g')
    await expect(page.locator('.latest-weight')).toContainText('未签署')
    await capture(page, 'animal-record')
    expect(reads.filter(path => path.endsWith('/detail'))).toHaveLength(1)
    expect(reads.filter(path => ['/animals', '/animal-overviews', '/gene-loci', '/alleles', '/genotypes',
      '/genotype-definitions', '/genotyping-records'].includes(path))).toEqual([])
  } finally {
    page.off('request', observe)
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('.n-drawer')).toBeHidden()
  await expect(page.locator('.table-wrap')).toContainText(pair[1])
}

async function standardReadback(page: Page) {
  const fixture = JSON.parse(readFileSync(join(marker.bundle, 'standard-v1', 'manifest.json'), 'utf8'))
  expect(fixture.datasetVersion).toBe('standard-v1')
  expect(fixture.synthetic).toBe(true)
  const counts = fixture.expectedCounts
  const projects = await getRows(page, '/projects')
  expect(projects).toHaveLength(counts.projects)
  expect(projects.filter(item => item.name.includes('人工测试沙盒'))).toHaveLength(1)
  expect(await getRows(page, '/animals')).toHaveLength(counts.animals)
  const cages = await getRows(page, '/cages')
  expect(cages).toHaveLength(counts.cages)
  await expect(page.locator('.cage-code.muri-id')).toHaveCount(counts.cages)
  await capture(page, 'standard-cages')
  const studies = []
  let measures = 0
  for (const item of projects) {
    studies.push(...await getRows(page, '/experiments?project_id=' + item.id))
    measures += (await getRows(page, '/measurements?project_id=' + item.id)).length
  }
  expect(studies).toHaveLength(counts.experiments)
  expect(measures).toBe(counts.measurements)
  console.log('Verified standard counts:', counts.projects, 'projects,', counts.cages, 'cages,',
    counts.animals, 'animals,', studies.length, 'experiments,', measures, 'measurements')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, 'standard-cages-mobile')
  await page.setViewportSize({ width: 1440, height: 940 })
  await page.goto(origin + '/#/animals')
  await expect(page.locator('.table-wrap .table-link').first()).toBeVisible()
  await capture(page, 'standard-animals')
  await page.goto(origin + '/#/experiments')
  const cards = page.locator('article.experiment-card')
  await expect(cards).toHaveCount(counts.experiments)
  for (const study of studies) {
    const card = cards.filter({ has: page.getByRole('heading', { name: study.name, exact: true }) })
    await expect(card).toContainText(study.animal_count + ' 只动物')
    await expect(card.getByRole('button', { name: '打开实验', exact: true })).toBeVisible()
  }
  const total = studies.reduce((sum, study) => sum + study.animal_count, 0)
  await expect(page.locator('.metrics > div').filter({ hasText: '已纳入动物' }).locator('strong')).toHaveText(String(total))
  await capture(page, 'standard-experiments')
}

async function phoneReadback(page: Page) {
  const engine = process.env.MURIARC_NATIVE_E2E_ENGINE
  const nav = page.getByRole('navigation', { name: '移动端主导航' })
  await expect(nav).toBeVisible()
  const links = page.locator('.workspace-nav a')
  await expect(links).toHaveCount(6)
  for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 0.99 })
  await capture(page, 'mobile-worksheet-' + engine)
  await nav.getByRole('link', { name: '动物', exact: true }).tap()
  await page.getByPlaceholder('搜索编号、品系、基因型或项目').fill(pair[0])
  await expect(page.locator('.animal-card')).toHaveCount(1)
  await button(page, '查看动物 ' + pair[0]).tap()
  const drawer = page.locator('.n-drawer')
  await expect(drawer.locator('.detail-summary')).toContainText(cage)
  await expect(drawer).toContainText(pair[0])
  await expect(drawer).toBeInViewport({ ratio: 0.98 })
  await expect(drawer.locator('.latest-weight')).toContainText('25 g')
  await expect(drawer.locator('.latest-weight')).toContainText('未签署')
  await capture(page, 'mobile-record-' + engine)
  await page.goto(origin + '/#/cages')
  await expect(drawer).toBeHidden()
  await button(page, '查找页面与操作').tap()
  await button(page, '查动物').tap()
  await page.getByRole('combobox', { name: '搜索页面与操作' }).fill('@' + pair[1])
  await page.getByRole('option').filter({ hasText: pair[1] }).tap()
  await expect(drawer).toContainText(pair[1])
  await expect(drawer.locator('.detail-summary')).toContainText(cage)
  await page.reload()
  await expect(drawer).toContainText(pair[1])
  await expect(drawer.locator('.detail-summary')).toContainText(cage)
}

async function layouts(page: Page) {
  for (const [route, heading] of [['cages', '笼位视图'], ['animals', '动物档案'], ['experiments', '实验管理'], ['ai', 'AI 助手']]) {
    await page.goto(origin + '/#/' + route)
    if (route === 'ai') await expect(page.locator('.ai-page .ai-shell').first()).toBeVisible()
    else await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible()
    if (route === 'cages') await expect(page.locator('.cage-card').filter({ hasText: cage })).toBeVisible()
    if (route === 'experiments') await expect(page.locator('article').filter({ hasText: experiment }).first()).toContainText('2 只动物')
    for (const width of [1440, 1024, 768, 375]) {
      await page.setViewportSize({ width, height: width < 500 ? 812 : 960 })
      await capture(page, route + '-' + width)
      if (route === 'ai') {
        const bottom = await page.locator('.ai-page .composer').evaluate(node => node.getBoundingClientRect().bottom)
        expect(bottom).toBeLessThanOrEqual((width < 500 ? 812 : 960) - (width <= 900 ? 62 : 0) + 1)
      }
    }
    await page.setViewportSize({ width: 1440, height: 940 })
  }
  await page.getByRole('link', { name: '配置 AI 模型' }).click()
  await expect(page).toHaveURL(/settings.*tab=ai/)
  await expect(page.getByRole('navigation', { name: '设置导航' }).getByText('AI 与模型').locator('..')).toHaveAttribute('aria-current', 'page')
}

test('native web, real session and PostgreSQL ' + phase, async ({ page }) => {
  mkdirSync(screenshotDir, { recursive: true })
  const errors: string[] = []
  page.on('pageerror', error => { errors.push(error.name) })
  page.on('response', response => {
    const url = new URL(response.url())
    if (response.status() >= 400 && !url.pathname.startsWith('/api/v1/auth/')) {
      errors.push(response.request().method() + ' ' + url.pathname + ' ' + response.status())
    }
  })
  if (standard) {
    await page.route('**/api/v1/**', async route => {
      const method = route.request().method()
      const path = new URL(route.request().url()).pathname
      if (method === 'GET' || (method === 'POST' && ['/api/v1/auth/login', '/api/v1/auth/logout'].includes(path))) {
        await route.continue()
      } else {
        errors.push('Unexpected standard dataset write ' + path)
        await route.abort()
      }
    })
  }
  await test.step('sign in with a synthetic owner', () => login(page))
  try {
    if (phase === 'write') {
      await test.step('create project, publish template, save start date', () => createProjectAndExperiment(page))
      await test.step('create cage, enroll two animals in a single session', () => registerAnimals(page))
      await test.step('validate the clipboard before confirming the batch', () => pasteAndConfirm(page))
      await test.step('enroll participants and enter two separate observation values', () => worksheet(page))
      await test.step('paste measurements and preserve unsigned status', () => pasteMeasurements(page))
    }
    if (standard) await test.step('read standard fixture identities and totals', () => standardReadback(page))
    else if (phase === 'members') {
      const privateConfig = JSON.parse(readFileSync(join(testRoot, 'config.json'), 'utf8'))
      await test.step('verify independent project registration and access', () =>
        testMembers(page, origin, privateConfig.root_password, project, pair, bulk[0], capture))
    } else await test.step('verify records and their associations over HTTP', () => readback(page))
    if (phase === 'read' || phase === 'workspace') {
      await test.step('look up one scoped record without loading the whole registry', () => lookup(page))
      await test.step('inspect responsive pages', () => layouts(page))
    }
    if (phase === 'mobile') await test.step('touch navigation, registry search and record reload', () => phoneReadback(page))
    if (phase === 'read' || phase === 'assistant') await test.step('local mock model, approvals and compression', () =>
      testAssistant(page, origin, phase === 'read' ? marker.id : Date.now().toString(36), capture))
    await page.goto(origin + '/#/settings')
    await page.getByText('安全与审计', { exact: true }).first().click()
    await button(page, '退出登录').click()
    await expect(page.getByRole('heading', { name: '登录实验室' })).toBeVisible()
    expect((await page.request.get(origin + '/api/v1/animals')).status()).toBe(401)
    expect(errors).toEqual([])
  } catch (error) {
    // All on-screen data here is synthetic. Never capture the login form.
    if (!page.url().includes('login') && !await page.locator('input[type="password"]').count()) {
      await page.screenshot({ path: join(screenshotDir, 'failed-' + phase + '.png'), animations: 'disabled' })
    }
    if (errors.length) console.error('Unexpected responses or page errors', errors)
    throw error
  }
})
