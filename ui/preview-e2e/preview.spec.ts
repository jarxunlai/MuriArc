import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const preview = pathToFileURL(resolve(process.env.MURIARC_PREVIEW_DIR ?? 'preview', 'MuriArc-Preview.html')).href

test('a local file opens offline, navigates and discards edits on refresh', async ({ page, browserName }) => {
  const errors: string[] = []
  const requests: string[] = []
  page.on('pageerror', error => errors.push(error.name))
  page.on('request', request => {
    if (!request.url().startsWith('data:') && request.url() !== preview) requests.push(request.resourceType())
  })
  // WebKit's offline switch also refuses file: navigation before reading the file.
  // Block network traffic at the request boundary on all three engines.
  await page.route(/^https?:/i, route => route.abort('internetdisconnected'))
  if (browserName !== 'webkit') await page.context().setOffline(true)
  await page.goto(preview)
  await expect(page.getByRole('heading', { name: '笼位视图', exact: true })).toBeVisible()
  await expect(page.locator('.cage-card')).toHaveCount(6)
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'none'/)
  await expect(page.locator('.demo-note:visible')).toContainText('刷新后还原')
  await expect.poll(() => page.evaluate(() => [...document.images].every(img => img.naturalWidth > 0))).toBe(true)
  await page.getByRole('button', { name: '新增笼位' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input').nth(0).fill('PREVIEW-07')
  await dialog.locator('input').nth(1).fill('SPF-A')
  await dialog.locator('input').nth(2).fill('R1')
  await dialog.getByRole('button', { name: '创建笼位' }).click()
  await expect(page.locator('.cage-card').filter({ hasText: 'PREVIEW-07' })).toBeVisible()
  await page.reload()
  await expect(page.locator('.cage-card')).toHaveCount(6)
  await expect(page.getByText('PREVIEW-07')).toHaveCount(0)
  await page.getByRole('link', { name: '动物档案' }).click()
  await expect(page.getByRole('heading', { name: '动物档案' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'M-26001', exact: true })).toBeVisible()
  await page.getByRole('link', { name: '实验管理' }).click()
  await expect(page.getByText('DEMO-2026-01', { exact: true })).toBeVisible()
  await page.getByText('打开实验', { exact: true }).first().click()
  await expect(page.getByRole('link', { name: /数据工作表/ })).toBeVisible()
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 810 })
    await expect(page.getByRole('navigation', { name: '移动端主导航' })).toBeVisible()
    await expect(page.locator('.demo-note:visible')).toContainText('刷新后还原')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  }
  await page.getByRole('link', { name: '笼位', exact: true }).click()
  await expect(page.locator('.cage-card')).toHaveCount(6)
  expect(errors).toEqual([])
  expect(requests).toEqual([])
})
