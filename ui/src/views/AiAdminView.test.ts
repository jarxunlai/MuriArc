import { flushPromises, shallowMount } from '@vue/test-utils'
import { NPopconfirm } from 'naive-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AiProviderEndpoint, SaveAiProviderEndpointInput } from '@/services/gateway'
import AiAdminView from './AiAdminView.vue'

const gatewayMock = vi.hoisted(() => ({
  getAiDiagnostics: vi.fn(),
  getAiLabSettings: vi.fn(),
  listAiProviderEndpoints: vi.fn(),
  listAiProviderPresets: vi.fn(),
  saveAiProviderEndpoint: vi.fn(),
  saveAiLabSettings: vi.fn(),
  disableAiProviderEndpoint: vi.fn(),
}))

vi.mock('@/services/gateway', () => ({ gateway: gatewayMock }))
vi.mock('naive-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('naive-ui')>()
  return {
    ...actual,
    useMessage: () => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }),
  }
})

type AiAdminVm = {
  draft: SaveAiProviderEndpointInput
  editEndpoint: (endpoint: AiProviderEndpoint) => void
  saveEndpoint: () => Promise<void>
}

describe('AiAdminView provider endpoint editing', () => {
  const responsesEndpoint: AiProviderEndpoint = {
    id: 'endpoint-1',
    builtin: false,
    enabled: true,
    providerKind: 'open_ai_compatible',
    protocol: 'openai_responses',
    label: 'Responses 出口',
    baseUrl: 'https://api.example.test/v1',
    revision: 3,
  }

  beforeEach(() => {
    gatewayMock.getAiDiagnostics.mockReset().mockResolvedValue(undefined)
    gatewayMock.getAiLabSettings.mockReset().mockResolvedValue(undefined)
    gatewayMock.listAiProviderEndpoints.mockReset().mockResolvedValue([responsesEndpoint])
    gatewayMock.listAiProviderPresets.mockReset().mockResolvedValue([])
    gatewayMock.saveAiProviderEndpoint.mockReset().mockResolvedValue(responsesEndpoint)
    gatewayMock.saveAiLabSettings.mockReset()
    gatewayMock.disableAiProviderEndpoint.mockReset()
  })

  it('never saves a fabricated policy after a load failure; retry restores the actual settings', async () => {
    const saved = { enabled: false, customUrlApprovalRequired: true, maxAutonomyMode: 'ask', revision: 9 }
    gatewayMock.getAiLabSettings.mockRejectedValueOnce(new Error('temporarily unavailable')).mockResolvedValueOnce(saved)
    gatewayMock.saveAiLabSettings.mockResolvedValue(saved)
    const wrapper = shallowMount(AiAdminView)
    await flushPromises()
    const vm = wrapper.vm as unknown as { load(): Promise<void>; savePolicy(): Promise<void> }
    expect(wrapper.get('.policy').text()).toContain('无法编辑')
    await vm.savePolicy()
    expect(gatewayMock.saveAiLabSettings).not.toHaveBeenCalled()
    await vm.load()
    await vm.savePolicy()
    expect(gatewayMock.saveAiLabSettings).toHaveBeenCalledExactlyOnceWith({
      enabled: false, customUrlApprovalRequired: true, maxAutonomyMode: 'ask',
    })
  })

  it('disables a shared endpoint only on explicit confirmation', async () => {
    const wrapper = shallowMount(AiAdminView)
    await flushPromises()
    const confirmation = wrapper.getComponent(NPopconfirm)
    confirmation.vm.$emit('negative-click')
    expect(gatewayMock.disableAiProviderEndpoint).not.toHaveBeenCalled()
    confirmation.vm.$emit('positive-click')
    await flushPromises()
    expect(gatewayMock.disableAiProviderEndpoint).toHaveBeenCalledExactlyOnceWith(responsesEndpoint.id)
  })

  it('requires confirmation before saving edits that turn off an enabled endpoint', async () => {
    const wrapper = shallowMount(AiAdminView)
    await flushPromises()
    const vm = wrapper.vm as unknown as AiAdminVm
    vm.editEndpoint(responsesEndpoint)
    vm.draft.enabled = false
    vm.draft.label = '修改并停用'
    await wrapper.vm.$nextTick()
    const editor = wrapper.get('.endpoint-editor')
    const confirm = editor.getComponent(NPopconfirm)
    confirm.vm.$emit('negative-click')
    expect(gatewayMock.saveAiProviderEndpoint).not.toHaveBeenCalled()
    expect(vm.draft.label).toBe('修改并停用')
    confirm.vm.$emit('positive-click')
    await flushPromises()
    expect(gatewayMock.saveAiProviderEndpoint).toHaveBeenCalledExactlyOnceWith({
      enabled: false, providerKind: 'open_ai_compatible', protocol: 'openai_responses',
      label: '修改并停用', baseUrl: responsesEndpoint.baseUrl,
    }, responsesEndpoint.id)
    expect(gatewayMock.disableAiProviderEndpoint).not.toHaveBeenCalled()
  })

  it('preserves a non-default protocol when only the endpoint label changes', async () => {
    const wrapper = shallowMount(AiAdminView)
    await flushPromises()
    const vm = wrapper.vm as unknown as AiAdminVm

    vm.editEndpoint(responsesEndpoint)
    vm.draft.label = '更新后的 Responses 出口'
    await vm.saveEndpoint()

    expect(gatewayMock.saveAiProviderEndpoint).toHaveBeenCalledWith({
      enabled: true,
      providerKind: 'open_ai_compatible',
      protocol: 'openai_responses',
      label: '更新后的 Responses 出口',
      baseUrl: 'https://api.example.test/v1',
    }, 'endpoint-1')
  })
})
