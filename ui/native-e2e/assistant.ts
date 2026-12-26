import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, type Locator, type Page } from '@playwright/test'

type Call = { name: string; args: Record<string, unknown> }

/** A synthetic Chat Completions upstream. It never authenticates to or
 * forwards traffic to another model. Only counts and tool names are retained. */
async function startMock() {
  const state = { calls: 0, summaries: 0, advertised: new Set<string>(), measurementOperations: [] as string[], next: undefined as Call | undefined }
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions' || request.headers.authorization) {
      response.writeHead(400).end()
      return
    }
    try {
      const parts: Buffer[] = []
      for await (const chunk of request) parts.push(chunk)
      const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
      const summary = data.messages[0]?.content?.startsWith('Summarize the enclosed older conversation')
      if (summary) state.summaries++
      for (const tool of data.tools ?? []) {
        state.advertised.add(tool.function.name)
        if (tool.function.name === 'mutation_draft') {
          state.measurementOperations = tool.function.parameters.properties.operation.enum
        }
      }
      state.calls++
      const call = summary ? undefined : state.next
      if (call) state.next = undefined
      const message = call ? {
        role: 'assistant', content: null, tool_calls: [{
          id: 'synthetic-' + state.calls, type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        }],
      } : { role: 'assistant', content: summary ? '旧记录仅供复核，保留待确认事项。' : '合成模型已返回结果，请核对记录。' }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({
        id: 'reply-' + state.calls, model: 'synthetic-model', object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 24, completion_tokens: 10, total_tokens: 34 },
      }))
    } catch {
      response.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No local test port')
  return { server, state, baseUrl: 'http://127.0.0.1:' + address.port + '/v1' }
}

export async function testAssistant(page: Page, origin: string, suffix: string,
  capture: (page: Page, name: string) => Promise<void>) {
  const csrf = await page.request.get(origin + '/api/v1/auth/csrf', { maxRedirects: 0 })
  if (!csrf.ok()) throw new Error('Missing synthetic owner session')
  const headers = { 'X-CSRF-Token': (await csrf.json()).data.csrf_token }
  const api = async (path: string, method = 'GET', data?: unknown) => {
    const response = await page.request.fetch(origin + '/api/v1' + path, { method, data, headers, maxRedirects: 0 })
    if (!response.ok()) throw new Error(method + ' ' + path.split('?')[0] + ' returned ' + response.status())
    return (await response.json()).data
  }
  const projectName = '助手验收 ' + suffix
  const { id: projectId } = await api('/projects', 'POST', { name: projectName })
  const { server, state, baseUrl } = await startMock()
  let endpointId: string | undefined
  try {
    const protocol = 'openai_chat_completions'
    const endpoint = await api('/admin/ai/endpoints', 'POST', {
      providerKind: 'local_http', protocol, label: 'Test ' + suffix, baseUrl, enabled: true,
    })
    endpointId = endpoint.id
    await api('/admin/ai', 'PUT', { enabled: true, customUrlApprovalRequired: true, maxAutonomyMode: 'ask' })
    const profile = await api('/ai/models', 'POST', {
      name: '本机合成模型 ' + suffix, protocol, transport: 'local_http', baseUrl,
      modelId: 'synthetic-model', supportsVision: false, contextWindowTokens: 65536,
      maxInputTokens: 32768, maxOutputTokens: 2048, historyTokenBudget: 1600, historyTurns: 20,
      temperature: 0, timeoutMs: 30000,
    })
    const defaults = await api('/ai/models/defaults')
    await api('/ai/models/defaults', 'PUT', {
      defaultConversationProfileId: profile.id, defaultVisionProfileId: null, expectedRevision: defaults.revision,
    })
    await page.goto(origin + '/#/ai')
    await page.reload()
    await expect(page.getByTestId('conversation-model-select')).toContainText('本机合成模型')
    await page.locator('.conversation-sidebar .n-base-selection').first().click()
    await page.locator('.n-base-select-option:visible').filter({ hasText: projectName }).click()
    await expect(page.locator('.context-scope')).toContainText(projectName)
    const prompt = page.getByLabel('发送给 AI 的消息')
    const send = async (text: string, next?: Call) => {
      await expect(prompt).toBeEnabled()
      state.next = next
      await prompt.fill(text)
      const sent = page.waitForResponse(r => r.url().endsWith('/api/v1/ai/turns'), { timeout: 15_000 })
      await prompt.press('Enter')
      const response = await sent
      if (!response.ok()) throw new Error('Synthetic turn failed with ' + response.status() + ' after ' + state.calls + ' requests')
      await expect(prompt).toBeEnabled()
      return (await response.json()).data
    }
    const code = 'BOT-' + suffix
    await send('为当前项目准备登记草稿 ' + code, {
      name: 'animal_registration_draft', args: { project_id: projectId, display_id: code, sex: 'female', strain: '合成品系' },
    })
    for (const name of ['animal_registration_draft', 'animal_note_draft', 'experiment_draft',
      'experiment_template_catalog', 'experiment_grouping_draft', 'breeding_catalog', 'breeding_pair_draft']) {
      expect(state.advertised.has(name)).toBe(true)
    }
    // The synthetic owner also has the independent measurement permission.
    expect(state.measurementOperations).toEqual(['record_measurement'])
    const registration = page.locator('.draft-card').filter({ hasText: '登记小鼠并加入项目' })
    await expect(registration.locator('.management-preview')).toContainText(code)
    const animalPath = '/animals?project_id=' + projectId
    expect(await api(animalPath)).toHaveLength(0)
    await expect(registration.locator('.management-preview')).toBeInViewport()
    await capture(page, 'ai-registration')
    await registration.locator('[data-testid^=approve-draft-]').click()
    await expect(registration).toContainText('已写入')
    await expect(registration.getByRole('link', { name: '查看动物档案' })).toBeVisible()
    const animals = await api(animalPath)
    expect(animals).toHaveLength(1)
    expect(animals[0].display_id).toBe(code)

    const signedApproval = async (card: Locator) => {
      const save = card.locator('[data-testid^=approve-draft-]')
      await expect(save).toBeDisabled()
      await card.locator('textarea').fill('已核对合成数据和项目范围')
      await expect(save).toBeDisabled()
      await card.getByRole('checkbox').click()
      await save.click()
      await expect(card).toContainText('已写入')
    }
    // All new records below are synthetic. A second animal and the catalog
    // are entered through the same permission-checked endpoints as the web UI.
    const second = await api('/animals', 'POST', {
      project_id: projectId, assignment_project_id: projectId, display_id: code + '-B', sex: 'male',
    })
    const locus = await api('/gene-loci', 'POST', { symbol: 'QA' + suffix })
    const allele = await api('/alleles', 'POST', { locus_id: locus.id, symbol: 'A', is_wild_type: true })
    const definition = await api('/genotype-definitions', 'POST', {
      name: 'Test definition ' + suffix,
      components: [{ locus_id: locus.id, allele_1_id: allele.id, allele_2_id: allele.id, mode: 'diploid', display_order: 0 }],
    })
    const line = await api('/breeding-lines', 'POST', {
      name: 'Test line ' + suffix, genotype_definition_ids: [definition.id],
    })
    const colony = await api('/colonies', 'POST', { breeding_line_id: line.id, name: '合成记录 ' + suffix })
    const pairName = '配对核对 ' + suffix
    await send('在当前项目预览已确认的合成配对记录', { name: 'breeding_pair_draft', args: {
      project_id: projectId, colony_id: colony.id, name: pairName, male_animal_id: second.id,
      female_animal_ids: [animals[0].id], started_at: new Date(Date.now() - 60_000).toISOString(),
    } })
    const pair = page.locator('.draft-card').filter({ hasText: '建立繁育配对' })
    await expect(pair.locator('.management-preview')).toContainText(colony.name)
    await expect(pair.locator('.management-preview')).toContainText(code + '-B')
    const pairsPath = '/breeding-pairs?colony_id=' + colony.id
    expect(await api(pairsPath)).toHaveLength(0)
    await expect(pair.locator('.management-preview')).toBeInViewport()
    await capture(page, 'ai-pair')
    await signedApproval(pair)
    const pairs = await api(pairsPath)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].name).toBe(pairName)
    expect(pairs[0].members.map((item: { animal_id: string }) => item.animal_id).sort())
      .toEqual([animals[0].id, second.id].sort())

    const studyName = '合成观察 ' + suffix
    const versions = await api('/experiment-template-versions?project_id=' + projectId)
    const published = versions.find((version: { status: string }) => version.status === 'published')
    expect(published).toBeDefined()
    const plan = { name: 'experiment_draft', args: {
      project_id: projectId, name: studyName, description: '使用合成记录测试留痕。', template_version_id: published.id,
    } }
    await send('请先提交研究者审核', plan)
    const design = page.locator('.draft-card').filter({ hasText: '创建实验草案' }).last()
    await expect(design.locator('.management-preview')).toContainText(published.name)
    const studies = '/experiments?project_id=' + projectId
    expect(await api(studies)).toHaveLength(0)
    await signedApproval(design)
    await expect(design.getByRole('link', { name: '打开实验' })).toBeVisible()
    const approved = await api(studies)
    expect(approved).toHaveLength(1)
    expect(approved[0]).toMatchObject({ name: studyName, status: 'draft', template_version_id: published.id })

    await send('核对当前项目的分组草案', { name: 'experiment_grouping_draft', args: {
      project_id: projectId, experiment_id: approved[0].id, seed: 7, cohort_names: ['甲组', '乙组'],
    } })
    const grouping = page.locator('.draft-card').filter({ hasText: '实验分组草案' })
    const review = grouping.locator('.management-preview')
    for (const text of [projectName, studyName, '甲组', '乙组', code, code + '-B']) await expect(review).toContainText(text)
    expect((await api(studies))[0].animal_count).toBe(0)
    await expect(review).toBeInViewport()
    await capture(page, 'ai-grouping')
    await signedApproval(grouping)
    const grouped = (await api(studies))[0]
    expect(grouped.animal_count).toBe(2)
    expect(grouped.groups.map((row: { count: number }) => row.count)).toEqual([1, 1])

    await send('准备一条只用于验证拒绝流程的备注', {
      name: 'animal_note_draft', args: { project_id: projectId, animal_id: animals[0].id, body: '未批准的合成备注' },
    })
    const note = page.locator('.draft-card').filter({ hasText: '添加动物备注' })
    await note.getByRole('button', { name: '拒绝' }).click()
    await expect(note).toContainText('已拒绝')
    const detail = await api('/animals/' + animals[0].id + '/detail?project_id=' + projectId)
    expect(JSON.stringify(detail).includes('未批准的合成备注')).toBe(false)

    await send('核对编号 M-010，以下都是合成说明。' + '样例文本'.repeat(540))
    const compacted = await send('继续核对 M-011，原始消息需要保留。')
    expect(state.summaries).toBeGreaterThan(0)
    await expect(page.locator('.message.assistant').last()).toBeInViewport()
    const context = compacted.trace.context
    expect(context.trimReasons).toContain('history_summarized')
    expect(context.packedInputTokens).toBeLessThan(context.unpackedInputTokens)
    console.log('Synthetic conversation estimated input', context.unpackedInputTokens, 'packed', context.packedInputTokens)
    const budget = page.locator('.budget')
    await expect(budget).toContainText('精简')
    await budget.locator('summary').click()
    await expect(budget).toContainText('原始消息仍可查阅')
    await capture(page, 'ai-compression')
    await budget.locator('summary').click()
    await page.getByRole('button', { name: '草稿记录 5', exact: true }).click()
    await expect(registration).toBeInViewport()
    await expect(registration.locator('dl')).not.toBeVisible()
    const threads = await api('/ai/conversations?project_id=' + projectId + '&limit=1')
    expect(threads).toHaveLength(1)
    const path = '/ai/conversations/' + threads[0].id
    const full = await api(path + '?limit=100')
    const decisions = full.messages.flatMap((entry: { response?: { drafts?: { status: string }[] } }) =>
      entry.response?.drafts ?? []).map((draft: { status: string }) => draft.status)
    expect(decisions).toEqual(['applied', 'applied', 'applied', 'applied', 'rejected'])
    const recent = await api(path + '?limit=2')
    const before = await api(path + '?limit=2&before_sequence=' + recent.messages[0].sequence)
    expect(before.messages[1].sequence).toBe(recent.messages[0].sequence - 1)
    expect(before.messages[0].content).toContain('M-010')
    expect(before.messages[0].content.length).toBeGreaterThan(2000)
    expect(await api('/ai/conversations?project_id=' + projectId + '&limit=1&offset=1')).toHaveLength(0)
    const groupHref = await grouping.getByRole('link', { name: '查看实验分组' }).getAttribute('href')
    const animalHref = await registration.getByRole('link', { name: '查看动物档案' }).getAttribute('href')
    expect(groupHref).toContain(approved[0].id + '/animals')
    expect(animalHref).toContain(animals[0].id)
    await pair.getByRole('link', { name: '查看繁育配对' }).click()
    await expect(page.locator('.select-row.selected')).toContainText(pairName)
    await expect(page.locator('.member-grid')).toContainText(code + '-B')
    await page.reload()
    await expect(page.locator('.select-row.selected')).toContainText(pairName)
    await page.goto(new URL(groupHref!, origin).href)
    await expect(page.locator('.workspace-section tbody')).toContainText(code + '-B')
    await page.goto(new URL(animalHref!, origin).href)
    await expect(page.locator('.n-drawer')).toContainText(code)
  } finally {
    try {
      if (endpointId) await api('/admin/ai/endpoints/' + endpointId + '/disable', 'POST')
    } finally {
      server.closeAllConnections()
      await new Promise<void>(done => server.close(() => done()))
    }
  }
}
