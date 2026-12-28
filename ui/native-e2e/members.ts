import { randomUUID } from 'node:crypto'
import { expect, type Locator, type Page } from '@playwright/test'

const button = (root: Locator | Page, name: string) => root.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog').last()
const field = (modal: Locator, label: string) => modal.locator('.n-form-item')
  .filter({ has: modal.page().locator('.n-form-item-label').filter({ hasText: label }) }).first()

// Keep private synthetic inputs out of action names, screenshots and assertions.
async function privateValue(input: Locator, value: string) {
  await input.evaluate((node, text) => {
    ;(node as HTMLInputElement).value = text
    node.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

export async function testMembers(
  owner: Page, origin: string, adminPassword: string, project: string, assigned: string[], unassigned: string,
  capture: (page: Page, name: string) => Promise<void>,
) {
  const id = randomUUID().slice(0, 8)
  const email = 'member-' + id + '@example.org'
  const password = 'Test-' + randomUUID()
  const api = origin + '/api/v1'
  const read = async (page: Page, path: string) => {
    const response = await page.request.get(api + path, { maxRedirects: 0 })
    expect(response.status()).toBe(200)
    return (await response.json()).data
  }
  const projects = await read(owner, '/projects') as Array<{ id: string; name: string }>
  const permitted = projects.find(entry => entry.name === project)!
  const other = projects.find(entry => entry.name !== project)!
  expect(other).toBeTruthy()
  const hidden = (await read(owner, '/animals') as Array<{ id: string; display_id: string }>)
    .find(animal => animal.display_id === unassigned)!
  expect(hidden).toBeTruthy()
  const newContext = () => owner.context().browser()!.newContext({ viewport: { width: 390, height: 844 } })
  const memberBrowser = await newContext()
  const member = await memberBrowser.newPage()
  const privateErrors: string[] = []
  member.on('pageerror', error => privateErrors.push(error.name))
  try {
    await owner.goto(origin + '/#/members')
    await expect(owner.getByRole('heading', { name: '成员管理' })).toBeVisible()
    await expect(button(owner, '邀请注册')).toBeEnabled()
    const noCsrf = await owner.request.post(api + '/admin/invitations', {
      data: { email, projectId: permitted.id, currentPassword: 'invalid' },
    })
    expect(noCsrf.status()).toBe(403)

    async function invite(address: string, screenshot: boolean) {
      await button(owner, '邀请注册').click()
      const modal = dialog(owner)
      await modal.getByLabel('受邀邮箱').fill(address)
      await modal.locator('.n-base-selection').click()
      await owner.locator('.n-base-select-option:visible').filter({ hasText: project }).first().click()
      if (screenshot) await capture(owner, 'invite-owner')
      await privateValue(modal.getByLabel('当前管理员密码'), adminPassword)
      const request = owner.waitForResponse(r => r.url().endsWith('/admin/invitations') && r.request().method() === 'POST')
      await button(modal, '生成邀请码').click()
      const response = await request
      expect(response.status()).toBe(201)
      expect(response.headers()['cache-control']).toContain('no-store')
      const code = await modal.getByLabel('一次性邀请码').inputValue()
      if (!code || code.length < 40) throw new Error('Missing one-time invitation')
      await button(modal, '完成').click()
      await expect(modal).not.toBeVisible()
      const pending = await read(owner, '/admin/invitations')
      if (JSON.stringify(pending).includes(code)) throw new Error('Invitation secret returned during listing')
      return code
    }

    const revoked = await invite(email, true)
    await button(owner, '邀请注册').click()
    await dialog(owner).getByRole('article').filter({ hasText: email }).getByRole('button', { name: '撤销' }).click()
    await privateValue(dialog(owner).getByLabel('当前管理员密码'), adminPassword)
    await button(dialog(owner), '确认撤销').click()
    await expect(dialog(owner).getByRole('article').filter({ hasText: email })).toHaveCount(0)
    await button(dialog(owner), '关闭').click()
    const register = (code: string, address = email) => member.request.post(api + '/auth/register', {
      data: { email: address, displayName: '课题组成员', code, password }, maxRedirects: 0,
    })
    expect((await register(revoked)).status()).toBe(400)
    const code = await invite(email, false)
    expect((await register(code, 'other-' + email)).status()).toBe(400)
    await member.goto(origin + '/#/login')
    await button(member, '收到邀请码？受邀注册').click()
    await expect(member.getByRole('heading', { name: '受邀注册' })).toBeVisible()
    await capture(member, 'invite-registration-mobile')
    await member.getByLabel('受邀邮箱').fill(email)
    await member.getByLabel('显示名称').fill('课题组成员')
    await privateValue(member.getByLabel('邀请码', { exact: true }), code)
    await privateValue(member.getByLabel('设置密码'), password)
    await privateValue(member.getByLabel('确认密码'), password)
    await button(member, '注册并加入项目').click()
    await expect(member.getByText('注册成功', { exact: false })).toBeVisible()
    expect((await member.request.get(api + '/auth/session')).status()).toBe(401)
    expect((await register(code)).status()).toBe(400)
    if (member.url().includes(code)) throw new Error('Invitation appeared in the address bar')
    await privateValue(member.locator('input[autocomplete="current-password"]'), password)
    await button(member, '登录').click()
    await expect(member.getByRole('heading', { name: '动物档案' })).toBeVisible()
    await expect(member.getByText(assigned[0], { exact: true }).first()).toBeVisible()
    await expect(button(member, '新增小鼠')).toHaveCount(0)
    await expect(member.getByText(unassigned, { exact: true })).toHaveCount(0)
    await expect(member.locator('.scope-role')).toHaveText('只读')
    for (const width of [320, 390]) {
      await member.setViewportSize({ width, height: 844 })
      await expect(member.locator('.scope-role')).toBeInViewport({ ratio: 1 })
      await expect.poll(() => member.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    }
    await capture(member, 'viewer-animals-mobile')
    const scoped = await read(member, '/animals?project_id=' + permitted.id)
    expect(scoped.map((row: { display_id: string }) => row.display_id).sort()).toEqual(assigned)
    const ownProjects = await read(member, '/projects')
    expect(ownProjects.map((row: { id: string }) => row.id)).toEqual([permitted.id])
    for (const path of ['/admin/users', '/admin/invitations', '/animals?project_id=' + other.id,
      '/animals/' + hidden.id + '?project_id=' + permitted.id, '/cages/availability']) {
      expect([403, 404]).toContain((await member.request.get(api + path)).status())
    }
    await member.goto(origin + '/#/experiments')
    await expect(member.getByRole('heading', { name: '实验管理' })).toBeVisible()
    await expect(member.locator('article').filter({ hasText: '体重追踪' }).first()).toContainText('2 只动物')
    await expect(button(member, '创建实验')).toHaveCount(0)
    await member.goto(origin + '/#/members')
    await expect(member.getByRole('heading', { name: '成员管理' })).toHaveCount(0)
    await expect(member).not.toHaveURL(/#\/members$/)
    await button(owner, '刷新').click()
    const card = owner.locator('.member-card').filter({ hasText: email })
    await expect(card).toContainText('只读')
    await expect(card).not.toContainText('必须改密')
    await owner.getByPlaceholder('搜索姓名或邮箱').fill('课题组成员')
    await expect(owner.locator('.member-card')).toHaveCount(1)
    await capture(owner, 'members-overview')
    await owner.getByPlaceholder('搜索姓名或邮箱').clear()
    await button(card, '停用账号').click()
    await privateValue(dialog(owner).locator('input[type=password]'), adminPassword)
    await button(dialog(owner), '确认变更').click()
    await expect(button(card, '重新启用')).toBeVisible()
    expect((await member.request.get(api + '/auth/session')).status()).toBe(401)
    await member.reload()
    await expect(member.getByRole('heading', { name: '登录实验室' })).toBeVisible()
    expect(privateErrors).toEqual([])
    console.log('PASS single-use signup, project viewer isolation and immediate suspension')
  } finally {
    await memberBrowser.close()
  }

  // Preserve the original admin-provisioned account path and forced change.
  const manualEmail = 'manual-' + id + '@example.org'
  const temporary = 'Initial-' + randomUUID()
  const manualBrowser = await newContext()
  try {
    await button(owner, '新建成员').click()
    const modal = dialog(owner)
    await field(modal, '显示名称').locator('input').fill('临时账号成员')
    await field(modal, '登录邮箱').locator('input').fill(manualEmail)
    await field(modal, '初始科研项目').locator('.n-base-selection').click()
    await owner.locator('.n-base-select-option:visible').filter({ hasText: project }).first().click()
    await privateValue(field(modal, '临时密码').locator('input'), temporary)
    await privateValue(field(modal, '当前管理员密码').locator('input'), adminPassword)
    await button(modal, '创建账号').click()
    await expect(owner.locator('.member-card').filter({ hasText: manualEmail })).toContainText('必须改密')
    const manual = await manualBrowser.newPage()
    await manual.goto(origin + '/#/login')
    await manual.locator('input[autocomplete="username"]').fill(manualEmail)
    await privateValue(manual.locator('input[autocomplete="current-password"]'), temporary)
    await button(manual, '登录').click()
    await expect(manual.getByRole('heading', { name: '设置新密码' })).toBeVisible()
    expect((await manual.request.get(api + '/projects')).status()).toBe(403)
    const changed = 'Changed-' + randomUUID()
    await privateValue(manual.locator('input[autocomplete="current-password"]'), temporary)
    for (const input of await manual.locator('input[autocomplete="new-password"]').all()) await privateValue(input, changed)
    await button(manual, '修改密码并继续').click()
    await expect(manual.getByRole('heading', { name: '动物档案' })).toBeVisible()
    await expect(manual.getByText(assigned[1], { exact: true }).first()).toBeVisible()
    console.log('PASS individually provisioned account and mandatory password change')
  } finally {
    await manualBrowser.close()
  }
}
