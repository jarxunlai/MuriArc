import { flushPromises, mount } from '@vue/test-utils'
import { NInputNumber, NPopconfirm } from 'naive-ui'
import { describe, expect, it, vi } from 'vitest'
import OperationsView from './OperationsView.vue'

const session = vi.hoisted(() => ({ value: undefined as { user: { isEnvironmentRoot: boolean } } | undefined }))
const gatewayMock = vi.hoisted(() => ({
  mode: 'remote' as const,
  getTechnicalLogPolicy: vi.fn(), saveTechnicalLogPolicy: vi.fn(),
  previewTechnicalLogCleanup: vi.fn(), cleanupTechnicalLogs: vi.fn(),
  listOperations: vi.fn(async (_query: URLSearchParams) => []),
}))

vi.mock('@/services/gateway', () => ({
  gateway: gatewayMock,
  currentAuthSession: session,
}))
vi.mock('naive-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('naive-ui')>()
  return { ...actual, useMessage: () => ({ error: vi.fn(), success: vi.fn() }) }
})

describe('OperationsView filters', () => {
  it('labels the default "all" filters and leaves them out of the query', async () => {
    const wrapper = mount(OperationsView, { global: { stubs: { PageHeader: true } } })
    await flushPromises()

    const filters = wrapper.get('.filters').text()
    expect(filters).toContain('全部活动')
    expect(filters).toContain('全部来源')
    const query = gatewayMock.listOperations.mock.calls[0]![0]
    expect(query.toString()).toBe('')
  })

  it('does not confirm cleanup using a policy the operator has not seen', async () => {
    session.value = { user: { isEnvironmentRoot: true } }
    gatewayMock.getTechnicalLogPolicy.mockResolvedValue({ maxRows: 2000, minRetentionDays: 30, revision: 1 })
    gatewayMock.previewTechnicalLogCleanup.mockResolvedValueOnce({ totalRows: 3000, eligibleRows: 4, policyRevision: 2 })
    const wrapper = mount(OperationsView, { global: { stubs: { PageHeader: true } } })
    try {
      await flushPromises()
      await wrapper.get('.log-policy').findAll('button').find((b) => b.text() === '预览清理')!.trigger('click')
      await flushPromises()
      expect(wrapper.find('.cleanup-preview').exists()).toBe(false)
      expect(wrapper.get('.log-policy').text()).toContain('重新读取策略')
      expect(gatewayMock.cleanupTechnicalLogs).not.toHaveBeenCalled()
    } finally {
      session.value = undefined
      wrapper.unmount()
    }
  })

  it('requires a fresh preview of the saved policy after edits or a failed refresh', async () => {
    session.value = { user: { isEnvironmentRoot: true } }
    gatewayMock.getTechnicalLogPolicy.mockResolvedValue({ maxRows: 2000, minRetentionDays: 30, revision: 1 })
    gatewayMock.saveTechnicalLogPolicy.mockResolvedValue({ maxRows: 3000, minRetentionDays: 30, revision: 2 })
    const savedPreview = { totalRows: 4000, eligibleRows: 2, cutoff: '2026-01-01', policyRevision: 2 }
    gatewayMock.previewTechnicalLogCleanup
      .mockResolvedValueOnce({ ...savedPreview, policyRevision: 1 })
      .mockResolvedValueOnce(savedPreview)
      .mockRejectedValueOnce(new Error('未能刷新'))
      .mockResolvedValueOnce(savedPreview)
    gatewayMock.cleanupTechnicalLogs.mockResolvedValue({ ...savedPreview, eligibleRows: 0 })
    const wrapper = mount(OperationsView, { global: { stubs: { PageHeader: true } } })
    const button = (label: string) => wrapper.get('.log-policy').findAll('button').find((b) => b.text() === label)!
    try {
      await flushPromises()
      expect(button('保存策略').attributes('disabled')).toBeDefined()
      await button('预览清理').trigger('click')
      await flushPromises()
      expect(wrapper.get('.cleanup-preview').text()).toContain('可删除 2 条')

      wrapper.findAllComponents(NInputNumber)[0]!.vm.$emit('update:value', 3000)
      await flushPromises()
      expect(wrapper.find('.cleanup-preview').exists()).toBe(false)
      expect(button('预览清理').attributes('disabled')).toBeDefined()
      await button('保存策略').trigger('click')
      await flushPromises()
      expect(gatewayMock.saveTechnicalLogPolicy).toHaveBeenCalledWith({
        maxRows: 3000, minRetentionDays: 30, expectedRevision: 1,
      })
      expect(wrapper.find('.cleanup-preview').exists()).toBe(false)
      await button('预览清理').trigger('click')
      await flushPromises()
      await button('预览清理').trigger('click')
      await flushPromises()
      expect(wrapper.find('.cleanup-preview').exists()).toBe(false)
      expect(gatewayMock.cleanupTechnicalLogs).not.toHaveBeenCalled()

      await button('预览清理').trigger('click')
      await flushPromises()
      wrapper.getComponent(NPopconfirm).vm.$emit('positive-click')
      await flushPromises()
      expect(gatewayMock.cleanupTechnicalLogs).toHaveBeenCalledExactlyOnceWith({
        expectedPolicyRevision: 2, expectedEligibleRows: 2,
      })
    } finally {
      session.value = undefined
      wrapper.unmount()
    }
  })
})
