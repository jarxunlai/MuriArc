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

  it('renders the verified measurement data instead of animal template columns, even for zero', async () => {
    data.previewImport.mockResolvedValueOnce({
      fileName: 'weights.csv', jobId: 'j-3', previewHash: 'fixture-hash',
      importKind: 'measurement', experimentId: 'experiment-1',
      headers: ['指标'], mapping: { columns: { measurement_key: '指标' } }, canConfirm: true, issues: [],
      previewRows: [{ animal_display_id: '0004', animal_id: 'a-4', row_number: '3', measurement_key: 'value_a',
        value: '0', measured_at: '2026-12-26T08:00:00Z', unit: 'g' }],
    })
    const wrapper = await openPreview()
    const table = wrapper.get('.row-preview')
    expect(table.findAll('th').map(cell => cell.text())).toEqual(
      ['动物编号', '测量指标', '测量值', '单位', '测量时间', '源行', '动物 UUID'],
    )
    expect(table.findAll('td').map(cell => cell.text())).toEqual(
      ['0004', 'value_a', '0', 'g', '2026-12-26T08:00:00Z', '3', 'a-4'],
    )
    const vm = wrapper.vm as unknown as { updateMapping(source: string, target: string | null): void }
    vm.updateMapping('指标', null)
    await flushPromises()
    expect(wrapper.find('.row-preview').exists()).toBe(false)
    expect(wrapper.get('.mapping-changed').text()).toContain('重新校验')
    wrapper.unmount()
  })

  it('keeps pasted content until explicit confirmation and isolates experimental drafts', async () => {
    data.previewImport.mockRejectedValueOnce(new Error('表格校验未通过'))
    data.confirmImport.mockResolvedValue({ counts: { animals: 1, animalEvents: 1, measurements: 0 } })
    const wrapper = mount(DataCenterView)
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      entryMode: 'file' | 'paste'; pastedText: string; importKind: 'animal' | 'measurement'
      selectedExperimentId: string; previewPasted(): Promise<void>; confirmImport(): Promise<void>
    }
    vm.entryMode = 'paste'
    vm.pastedText = 'display_id\tsex\n001\tfemale'
    await vm.previewPasted()
    await flushPromises()
    expect(notify.error).toHaveBeenCalledWith('表格校验未通过')
    expect((wrapper.get('#paste-table').element as HTMLTextAreaElement).value).toContain('001')
    vm.importKind = 'measurement'
    vm.selectedExperimentId = 'experiment-1'
    expect(vm.pastedText).toBe('')
    vm.pastedText = 'A'
    vm.selectedExperimentId = 'experiment-2'
    expect(vm.pastedText).toBe('')
    vm.pastedText = 'B'
    vm.selectedExperimentId = 'experiment-1'
    expect(vm.pastedText).toBe('A')
    vm.importKind = 'animal'
    await vm.previewPasted()
    expect(data.previewImport).toHaveBeenCalledTimes(2)
    const file = data.previewImport.mock.calls[1][0] as File
    expect(file.name).toBe('muriarc-animal-paste.csv')
    expect(file.type).toBe('text/csv')
    expect(file.size).toBe('display_id,sex\r\n001,female\r\n'.length)
    expect(data.confirmImport).not.toHaveBeenCalled()
    await vm.confirmImport()
    expect(data.confirmImport).toHaveBeenCalledExactlyOnceWith('fixture-job', 'fixture-hash')
    expect(vm.pastedText).toBe('')
    wrapper.unmount()
  })

  it('discards a late preview on project change and never confirms another project’s job', async () => {
    let finish!: (value: unknown) => void
    data.previewImport.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const wrapper = mount(DataCenterView)
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      pastedText: string; previewPasted(): Promise<void>; confirmImport(): Promise<void>; step: number
    }
    vm.pastedText = 'display_id\tsex\nM-100\tmale'
    const pending = vm.previewPasted()
    expect(vm.step).toBe(2)
    currentProjectId.value = 'another-project'
    finish({
      fileName: 'old-file.csv', jobId: 'old-job', previewHash: 'old-hash',
      headers: [], mapping: { columns: {} }, previewRows: [], issues: [], canConfirm: true,
    })
    await pending
    expect(vm.pastedText).toBe('')
    expect(vm.step).toBe(1)
    await vm.confirmImport()
    expect(data.confirmImport).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('old-file.csv')
    wrapper.unmount()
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
