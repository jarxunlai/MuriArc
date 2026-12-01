import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryRecord } from '@/services/gateway'
import { currentProjectId } from '@/services/projectContext'
import LibraryView from './LibraryView.vue'

const gatewayMock = vi.hoisted(() => ({
  listProjects: vi.fn(),
  listLibrary: vi.fn(),
  deleteAttachment: vi.fn(),
  uploadAttachment: vi.fn(),
}))

vi.mock('@/services/gateway', () => ({ gateway: gatewayMock }))
vi.mock('naive-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('naive-ui')>()
  return { ...actual, useMessage: () => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }) }
})

const libraryEntry: LibraryRecord = {
  attachment: {
    id: 'attachment-1',
    projectId: 'project-1',
    entityType: 'project',
    entityId: 'project-1',
    fileName: 'gel.png',
    mediaType: 'image/png',
    sizeBytes: 1024,
    sha256: 'a'.repeat(64),
    version: 1,
    revision: 4,
    contentHref: '/attachments/attachment-1/content',
    previewHref: '/attachments/attachment-1/preview',
    previewSupported: true,
    createdAt: '2026-07-21T00:00:00Z',
  },
  links: [],
  derivatives: [],
  status: 'ready',
}

const stubs = {
  PageHeader: { template: '<header><slot name="actions" /></header>' },
  Button: { template: '<button><slot name="icon" /><slot /></button>' },
  Select: true,
  Tag: { template: '<span><slot /></span>' },
  Popconfirm: { template: '<span><slot name="trigger" /><slot /></span>' },
  Empty: true,
}

describe('LibraryView', () => {
  beforeEach(() => {
    currentProjectId.value = 'project-1'
    gatewayMock.listProjects.mockReset().mockResolvedValue([
      { id: 'project-1', name: 'Project one' },
      { id: 'project-2', name: 'Project two' },
    ])
    gatewayMock.listLibrary.mockReset().mockResolvedValue([libraryEntry])
    gatewayMock.uploadAttachment.mockReset().mockResolvedValue(libraryEntry.attachment)
    gatewayMock.deleteAttachment.mockReset().mockResolvedValue(libraryEntry.attachment)
  })

  it('retries a failed project list from the page and labels the sole available project', async () => {
    gatewayMock.listProjects.mockRejectedValueOnce(new Error('暂时离线')).mockResolvedValueOnce([{ id: 'project-1', name: '唯一项目' }])
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()
    await wrapper.get('button[aria-label="刷新项目资料库"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.library-scope').text()).toBe('唯一项目')
    expect(gatewayMock.listLibrary).toHaveBeenCalledWith('project-1')
    expect(wrapper.get('input[type=file]').element).toHaveProperty('disabled', false)
    wrapper.unmount()
  })

  it('reloads project scoped records and clears upload status when switching projects', async () => {
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()

    expect(gatewayMock.listLibrary).toHaveBeenCalledWith('project-1')
    ;(wrapper.vm as unknown as { uploads: Array<{ name: string; status: string }> }).uploads = [
      { name: 'old.pdf', status: '完成' },
    ]
    await (wrapper.vm as unknown as { changeProject: (value: string) => Promise<void> })
      .changeProject('project-2')

    expect(gatewayMock.listLibrary).toHaveBeenLastCalledWith('project-2')
    expect((wrapper.vm as unknown as { uploads: unknown[] }).uploads).toEqual([])
  })

  it('does not target the first project when several are available and no project is active', async () => {
    currentProjectId.value = undefined
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()
    expect(gatewayMock.listLibrary).not.toHaveBeenCalled()
    expect(wrapper.get('input[type=file]').element).toHaveProperty('disabled', true)
    wrapper.unmount()
  })

  it('ignores late project reads and does not display stale records while switching', async () => {
    let release!: (rows: LibraryRecord[]) => void
    gatewayMock.listLibrary.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()
    gatewayMock.listLibrary.mockResolvedValueOnce([])
    await (wrapper.vm as unknown as { changeProject: (value: string) => Promise<void> }).changeProject('project-2')
    release([libraryEntry])
    await flushPromises()
    expect(wrapper.text()).not.toContain('gel.png')
    wrapper.unmount()
  })

  it('binds a batch to one project, prevents overlapping uploads, and restores the picker after completion', async () => {
    let release!: () => void
    gatewayMock.uploadAttachment.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve }))
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()
    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', { value: [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')] })
    await input.trigger('change')
    expect(input.element).toHaveProperty('disabled', true)
    const vm = wrapper.vm as unknown as { changeProject: (value: string) => Promise<void> }
    await vm.changeProject('project-2')
    await input.trigger('change')
    expect(gatewayMock.uploadAttachment).toHaveBeenCalledTimes(1)
    release()
    await flushPromises()
    expect(gatewayMock.uploadAttachment.mock.calls.map(([upload]) => [upload.projectId, upload.entityId, upload.fileName]))
      .toEqual([['project-1', 'project-1', 'a.csv'], ['project-1', 'project-1', 'b.csv']])
    expect(input.element).toHaveProperty('disabled', false)
    wrapper.unmount()
  })

  it('deletes a library attachment with revision protection', async () => {
    const wrapper = mount(LibraryView, { global: { stubs } })
    await flushPromises()

    await (wrapper.vm as unknown as { deleteEntry: (entry: LibraryRecord) => Promise<void> })
      .deleteEntry(libraryEntry)

    expect(gatewayMock.deleteAttachment).toHaveBeenCalledWith({
      id: 'attachment-1',
      expectedRevision: 4,
      reason: 'project library deletion',
    })
    expect(gatewayMock.listLibrary).toHaveBeenLastCalledWith('project-1')
  })
})
