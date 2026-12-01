import { flushPromises, mount } from '@vue/test-utils'
import { NPopconfirm } from 'naive-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DataCenterView from './DataCenterView.vue'
import { currentProjectId } from '@/services/projectContext'

const data = vi.hoisted(() => ({
  animalImportTemplateFormats: ['csv'],
  createExport: vi.fn(), downloadArtifact: vi.fn(),
  previewImport: vi.fn(), cancelImport: vi.fn(), confirmImport: vi.fn(),
  getAnimalImportSchema: vi.fn(async () => ({ fields: [] })),
}))
const gateway = vi.hoisted(() => ({
  mode: 'local', listDataJobs: vi.fn(), listGenotypeDefinitions: vi.fn(async () => []),
}))
const notify = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }))
vi.mock('naive-ui', async (original) => ({
  ...await original<typeof import('naive-ui')>(), useMessage: () => notify,
}))
vi.mock('@/services/gateway', () => ({ gateway }))
vi.mock('@/services/dataGateway', async (original) => ({
  ...await original<typeof import('@/services/dataGateway')>(), createDataGateway: () => data,
}))
vi.mock('vue-router', async (original) => ({
  ...await original<typeof import('vue-router')>(),
  useRoute: () => ({ meta: { animalData: true } }), useRouter: () => ({ push: vi.fn() }),
}))

async function openPreview() {
  const wrapper = mount(DataCenterView)
  await flushPromises()
  const picker = wrapper.get('input[type=file]')
  Object.defineProperty(picker.element, 'files', { value: [new File(['test'], 'fixture.csv')] })
  await picker.trigger('change')
  await flushPromises()
  return wrapper
}

describe('DataCenter import preview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    gateway.listDataJobs.mockResolvedValue([])
    data.previewImport.mockResolvedValue({
      fileName: 'fixture.csv', jobId: 'fixture-job', previewHash: 'fixture-hash',
      headers: [], mapping: { columns: {} }, previewRows: [], issues: [], canConfirm: true,
    })
  })

  it('retries a failed download using the same generated file without creating another export', async () => {
    const artifact = { jobId: 'export-1', kind: 'export', fileName: 'fixture.csv', mediaType: 'text/csv',
      sizeBytes: 12, sha256: 'a'.repeat(64) }
    data.createExport.mockResolvedValue(artifact)
    data.downloadArtifact.mockRejectedValueOnce(new Error('传输已中断')).mockResolvedValueOnce(undefined)
    const wrapper = mount(DataCenterView)
    await flushPromises()
    const vm = wrapper.vm as unknown as { createExport(): Promise<void> }
    await vm.createExport()
    expect(wrapper.get('.download-recovery').text()).toContain('fixture.csv')
    expect(notify.error).not.toHaveBeenCalled()
    await vm.createExport()
    await wrapper.get('.download-recovery button').trigger('click')
    await flushPromises()
    expect(data.createExport).toHaveBeenCalledTimes(1)
    expect(data.downloadArtifact.mock.calls).toEqual([[artifact], [artifact]])
    expect(wrapper.find('.download-recovery').exists()).toBe(false)
    wrapper.unmount()
  })

  it('drops a pending download when the active project changes', async () => {
    data.createExport.mockResolvedValue({ jobId: 'old-job', fileName: 'private.csv', sha256: 'a'.repeat(64) })
    data.downloadArtifact.mockRejectedValueOnce(new Error('interrupted'))
    const wrapper = mount(DataCenterView)
    await flushPromises()
    const vm = wrapper.vm as unknown as { createExport(): Promise<void> }
    await vm.createExport()
    expect(wrapper.get('.download-recovery').text()).toContain('private.csv')
    currentProjectId.value = 'other-project'
    await flushPromises()
    expect(wrapper.find('.download-recovery').exists()).toBe(false)
    currentProjectId.value = undefined
    wrapper.unmount()
  })

  it.each(['unmount', 'project change'])('does not start a late download after %s', async (transition) => {
    let finish!: (value: { fileName: string; sha256: string }) => void
    data.createExport.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const wrapper = mount(DataCenterView)
    await flushPromises()
    const work = (wrapper.vm as unknown as { createExport(): Promise<void> }).createExport()
    if (transition === 'unmount') wrapper.unmount()
    else currentProjectId.value = 'other-project'
    finish({ fileName: 'previous-scope.csv', sha256: 'a'.repeat(64) })
    await work
    expect(data.downloadArtifact).not.toHaveBeenCalled()
    if (transition !== 'unmount') wrapper.unmount()
    currentProjectId.value = undefined
  })

  it('retains the pending preview after a failed cancellation and clears it only after success', async () => {
    data.cancelImport.mockRejectedValueOnce(new Error('任务暂不可用')).mockResolvedValueOnce(undefined)
    const wrapper = await openPreview()
    expect(wrapper.text()).not.toContain('新建导入')
    expect(wrapper.get('.mapping-preview').text()).toContain('fixture.csv')
    expect(data.cancelImport).not.toHaveBeenCalled()
    wrapper.getComponent(NPopconfirm).vm.$emit('positive-click')
    await flushPromises()
    expect(wrapper.get('.mapping-preview').text()).toContain('fixture.csv')
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('当前预览已保留'))
    wrapper.getComponent(NPopconfirm).vm.$emit('positive-click')
    await flushPromises()
    expect(data.cancelImport.mock.calls).toEqual([['fixture-job'], ['fixture-job']])
    expect(data.confirmImport).not.toHaveBeenCalled()
    expect(wrapper.find('.drop-zone').exists()).toBe(true)
  })

  it('keeps both the preview and the confirmed receipt when only the task list fails', async () => {
    gateway.listDataJobs.mockRejectedValue(new Error('history unavailable'))
    data.confirmImport.mockResolvedValue({ counts: { animals: 1, animalEvents: 1, measurements: 0 } })
    const wrapper = await openPreview()
    expect(wrapper.get('.file-summary').text()).toContain('fixture.csv')
    expect(wrapper.get('.jobs-section [role=status]').text()).toContain('任务列表未能刷新')
    expect(data.confirmImport).not.toHaveBeenCalled()
    await wrapper.get('.import-actions button.n-button--primary-type').trigger('click')
    await flushPromises()
    expect(data.confirmImport).toHaveBeenCalledExactlyOnceWith('fixture-job', 'fixture-hash')
    expect(wrapper.get('.created').text()).toContain('动物 1')
    expect(notify.error).not.toHaveBeenCalled()
  })
})
