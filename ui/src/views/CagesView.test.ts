import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CagesView from './CagesView.vue'
import { currentAuthSession, currentProjectId } from '@/services/projectContext'

const gateway = vi.hoisted(() => ({
  mode: 'local', cageAvailability: vi.fn(), listCages: vi.fn(), listAnimals: vi.fn(), moveAnimals: vi.fn(),
}))
vi.mock('@/services/gateway', () => ({ gateway }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('naive-ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('naive-ui')>(),
  useMessage: () => ({ info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() }),
}))

const stubs = {
  PageHeader: true, Select: true, Input: true, Progress: true, Checkbox: true, Form: true,
  Button: { template: '<button><slot /></button>' },
  Modal: { props: ['show'], template: '<section v-if="show" role="dialog"><slot /><slot name="footer" /></section>' },
  Spin: { template: '<div><slot /></div>' },
}
describe('cage transfer confirmation', () => {
  beforeEach(() => {
    gateway.listCages.mockResolvedValue([
      { id: 'a', code: 'A01', capacity: 5, room: 'SPF', rack: 'R1', animalIds: ['m1', 'm2'], status: 'normal', summary: 'occupied' },
      { id: 'b', code: 'B02', capacity: 5, room: 'SPF', rack: 'R1', animalIds: [], status: 'empty', summary: 'empty' },
    ])
    gateway.listAnimals.mockResolvedValue([
      { id: 'm1', code: 'M-001', cageId: 'a' }, { id: 'm2', code: 'M-002', cageId: 'a' },
    ])
    gateway.moveAnimals.mockReset().mockResolvedValue(undefined)
  })
  it('does not label unknown sex or a missing animal projection as female', async () => {
    gateway.listAnimals.mockResolvedValueOnce([{ id: 'm1', code: 'M-001', cageId: 'a', sex: 'unknown' }])
    const wrapper = mount(CagesView, { global: { stubs } })
    await flushPromises()
    expect(wrapper.findAll('.animal-chip small').map((chip) => chip.text())).toEqual(['？ ·', '？ ·'])
    wrapper.unmount()
  })

  it('disables a destination that cannot hold the whole incoming group', async () => {
    const wrapper = mount(CagesView, { global: { stubs } })
    await flushPromises()
    const vm = wrapper.vm as unknown as { pendingMoveIds: string[]; cages: Array<{ capacity: number }>; targetOptions: Array<{ disabled: boolean }> }
    vm.cages[1].capacity = 1
    vm.pendingMoveIds = ['m1', 'm2']
    expect(vm.targetOptions[1].disabled).toBe(true)
    vm.pendingMoveIds = ['m1']
    expect(vm.targetOptions[1].disabled).toBe(false)
    wrapper.unmount()
  })

  it('includes empty lab cages only for a manager and checks the full occupancy on project transfers', async () => {
    gateway.mode = 'remote'
    currentProjectId.value = 'p'
    currentAuthSession.value = {
      user: { id: 'manager', labId: 'lab', displayName: 'Manager', labRoles: ['animal_manager'], projectRoles: [],
        authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false },
      csrfAvailable: true,
    }
    gateway.cageAvailability.mockResolvedValueOnce([
      { id: 'other-full', section: 'B', code: 'Full', capacity: 1, occupied: 1 },
      { id: 'other-open', section: 'C', code: 'Empty', capacity: 3, occupied: 0 },
    ])
    const wrapper = mount(CagesView, { global: { stubs } })
    try {
      await flushPromises()
      const vm = wrapper.vm as unknown as {
        reviewMove(ids: string[]): void
        targetOptions: Array<{ value: string; disabled: boolean }>
      }
      vm.reviewMove(['m1'])
      await flushPromises()
      expect(vm.targetOptions).toMatchObject([
        { value: 'other-full', disabled: true }, { value: 'other-open', disabled: false },
      ])
      expect(gateway.moveAnimals).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      currentAuthSession.value = undefined
      currentProjectId.value = undefined
      gateway.mode = 'local'
    }
  })

  it('previews only the dragged animal; cancel leaves the checkbox selection and records no transfer', async () => {
    const wrapper = mount(CagesView, { global: { stubs } })
    await flushPromises()
    const vm = wrapper.vm as unknown as { selectedAnimalIds: string[] }
    vm.selectedAnimalIds = ['m2']
    const target = wrapper.findAll('.cage-card')[1]
    const drop = { dataTransfer: { getData: () => 'm1' } }
    await target.trigger('drop', drop)
    expect(gateway.moveAnimals).not.toHaveBeenCalled()
    const dialog = wrapper.get('[role=dialog]')
    expect(dialog.text()).toContain('M-001')
    expect(dialog.text()).not.toContain('M-002')
    await dialog.findAll('button').find((b) => b.text() === '取消')!.trigger('click')
    expect(gateway.moveAnimals).not.toHaveBeenCalled()
    expect(vm.selectedAnimalIds).toEqual(['m2'])

    await target.trigger('drop', drop)
    await wrapper.get('[role=dialog]').findAll('button').find((b) => b.text() === '确认移动')!.trigger('click')
    await flushPromises()
    expect(gateway.moveAnimals).toHaveBeenCalledExactlyOnceWith(['m1'], 'b')
    expect(vm.selectedAnimalIds).toEqual(['m2'])
    wrapper.unmount()
  })
})
