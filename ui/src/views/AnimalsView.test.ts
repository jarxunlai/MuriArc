import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Animal, AnimalDetail } from '@/domain/models'
import AnimalsView from './AnimalsView.vue'
import { currentAuthSession } from '@/services/projectContext'

const gatewayMock = vi.hoisted(() => ({
  mode: 'remote' as const,
  displayName: '共享实验室',
  listAnimals: vi.fn(),
  listCages: vi.fn(),
  cageAvailability: vi.fn(),
  createAnimal: vi.fn(),
  listProjects: vi.fn(),
  getAnimal: vi.fn(),
  getAnimalDetail: vi.fn(),
  listGeneLoci: vi.fn(),
  listAlleles: vi.fn(),
  listGenotypes: vi.fn(),
  listGenotypeDefinitions: vi.fn(),
  listGenotypingRecords: vi.fn(),
  getGenotypingBatchForRecord: vi.fn(),
  listAttachments: vi.fn(),
}))

vi.mock('@/services/gateway', () => ({ gateway: gatewayMock }))
vi.mock('naive-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('naive-ui')>()
  return {
    ...actual,
    useMessage: () => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }),
  }
})

const animal: Animal = {
  id: 'animal-1',
  code: 'M-001',
  sex: 'female',
  strain: 'C57BL/6J',
  genotype: '待确认',
  birthDate: '2026-06-01',
  status: 'active',
  cageId: null,
  projectNames: ['DEMO'],
  timeline: [],
}

const detail: AnimalDetail = {
  timeline: [],
  experiments: [],
  measurements: [],
  pedigree: [],
  samples: [],
  attachments: [],
  auditVisible: true,
  audits: [],
  provenance: [],
}

function testRouter(location: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/animals', component: AnimalsView }],
  })
  void router.push(location)
  return router
}

describe('AnimalsView remote access context', () => {
  beforeEach(() => {
    gatewayMock.listAnimals.mockReset().mockResolvedValue([animal])
    gatewayMock.listCages.mockReset().mockResolvedValue([])
    gatewayMock.listProjects.mockReset().mockResolvedValue([])
    gatewayMock.getAnimal.mockReset().mockResolvedValue(animal)
    gatewayMock.getAnimalDetail.mockReset().mockResolvedValue(detail)
    gatewayMock.listGeneLoci.mockReset().mockResolvedValue([])
    gatewayMock.listAlleles.mockReset().mockResolvedValue([])
    gatewayMock.listGenotypes.mockReset().mockResolvedValue([])
    gatewayMock.listGenotypeDefinitions.mockReset().mockResolvedValue([])
    gatewayMock.listGenotypingRecords.mockReset().mockResolvedValue([])
    gatewayMock.getGenotypingBatchForRecord.mockReset().mockResolvedValue(undefined)
    gatewayMock.listAttachments.mockReset().mockResolvedValue([])
  })

  it('registers consecutive individuals without reloading the entire registry until close', async () => {
    currentAuthSession.value = {
      csrfAvailable: true, user: {
        id: 'manager', labId: 'lab', displayName: 'Manager', labRoles: ['animal_manager'],
        projectRoles: [], authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
      },
    }
    gatewayMock.listProjects.mockResolvedValue([{ id: 'p1', name: 'Project' }])
    gatewayMock.cageAvailability.mockResolvedValue([{ id: 'c1', section: 'A', code: 'C1', capacity: 2, occupied: 0 }])
    gatewayMock.listAnimals.mockResolvedValue([{ ...animal, code: 'M-002' }])
    gatewayMock.createAnimal.mockImplementation(async (entry: { displayId: string; cageId: string }) =>
      ({ ...animal, id: entry.displayId, code: entry.displayId, cageId: entry.cageId }))
    const router = testRouter('/animals?project_id=p1')
    await router.isReady()
    const wrapper = mount(AnimalsView, { global: {
      plugins: [router], stubs: { PageHeader: true, DataTable: true, Drawer: true, Modal: true },
    } })
    try {
      await flushPromises()
      const vm = wrapper.vm as unknown as {
        openCreate(): Promise<void>; createAnimal(): Promise<void>; newAnimal: {
          displayId: string; cageId: string | null; sex: string; strain: string; birthDate: number | null
          initialGenotypingRecords: unknown[]
        }
        continuousEntry: boolean; assignOnCreate: boolean; showCreate: boolean; registrationCount: number
      }
      await vm.openCreate()
      vm.continuousEntry = true
      vm.assignOnCreate = true
      Object.assign(vm.newAnimal, {
        displayId: 'M-001', sex: 'female', strain: 'A', birthDate: Date.now(), cageId: 'c1',
        initialGenotypingRecords: [{ genotypeDefinitionId: 'g', state: 'expected', method: '', notes: '' }],
      })
      await vm.createAnimal()
      expect(gatewayMock.createAnimal).toHaveBeenCalledWith(expect.objectContaining({
        displayId: 'M-001', cageId: 'c1', assignmentProjectId: 'p1', sex: 'female',
      }))
      expect(vm.newAnimal).toMatchObject({
        displayId: 'M-003', strain: 'A', cageId: 'c1', sex: 'unknown', birthDate: null, initialGenotypingRecords: [],
      })
      await vm.createAnimal()
      expect(vm.newAnimal.cageId).toBeNull()
      expect(vm.registrationCount).toBe(2)
      expect(gatewayMock.listAnimals).toHaveBeenCalledOnce()
      vm.showCreate = false
      await flushPromises()
      expect(gatewayMock.listAnimals).toHaveBeenCalledTimes(2)
      expect(vm.newAnimal.displayId).toBe('')
    } finally {
      wrapper.unmount()
      currentAuthSession.value = undefined
    }
  })

  it('forwards the route project_id when hydrating an animal detail', async () => {
    const projectId = 'ed8f6474-a192-4f1e-bb5c-51032ca94c80'
    const router = testRouter(`/animals?animal=${animal.id}&project_id=${projectId}`)
    await router.isReady()

    mount(AnimalsView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          Button: true,
          DataTable: true,
          Drawer: { template: '<div><slot /></div>' },
          DrawerContent: { template: '<div><slot name="header" /><slot /></div>' },
          Empty: true,
          Input: true,
          Select: true,
          Spin: { template: '<div><slot /></div>' },
          TabPane: { template: '<div><slot /></div>' },
          Tabs: { template: '<div><slot /></div>' },
          Tag: { template: '<span><slot /></span>' },
          Timeline: { template: '<div><slot /></div>' },
          TimelineItem: { template: '<div><slot /></div>' },
        },
      },
    })
    await flushPromises()

    expect(gatewayMock.getAnimal).toHaveBeenCalledWith(animal.id, { projectId })
    expect(gatewayMock.getAnimalDetail).toHaveBeenCalledWith(animal.id, { projectId })
    expect(gatewayMock.listGenotypes).not.toHaveBeenCalled()
    expect(gatewayMock.listGeneLoci).not.toHaveBeenCalled()
    expect(gatewayMock.listGenotypeDefinitions).not.toHaveBeenCalled()
    expect(gatewayMock.listGenotypingRecords).not.toHaveBeenCalled()
    gatewayMock.listGeneLoci.mockResolvedValue(Array.from({ length: 500 }, (_, i) => ({ id: 'locus-' + i, symbol: String(i) })))
    gatewayMock.listGenotypes.mockResolvedValue([{ id: 'r1', locusId: 'locus-317' }, { id: 'r2', locusId: 'locus-317' }])
    await router.replace({ query: { ...router.currentRoute.value.query, tab: 'genotypes' } })
    await flushPromises()
    expect(gatewayMock.listAlleles).toHaveBeenCalledExactlyOnceWith('locus-317', projectId, true)
  })

  it('shows the source batch and its gel evidence for a batch-created genotype record', async () => {
    const projectId = 'ed8f6474-a192-4f1e-bb5c-51032ca94c80'
    gatewayMock.listGenotypeDefinitions.mockResolvedValue([{
      id: 'definition-1',
      name: 'Cre/loxP',
      components: [],
      revision: 1,
      createdAt: '2026-07-25T08:00:00.000Z',
      updatedAt: '2026-07-25T08:00:00.000Z',
    }])
    gatewayMock.listGenotypingRecords.mockResolvedValue([{
      id: 'record-1',
      projectId,
      animalId: animal.id,
      genotypeDefinitionId: 'definition-1',
      state: 'confirmed',
      assessedAt: '2026-07-25T08:00:00.000Z',
      method: 'PCR + 凝胶电泳',
      notes: '条带清晰',
      revision: 1,
      createdAt: '2026-07-25T08:05:00.000Z',
      updatedAt: '2026-07-25T08:05:00.000Z',
    }])
    gatewayMock.getGenotypingBatchForRecord.mockResolvedValue({
      id: 'batch-1',
      projectId,
      batchNumber: 'PCR-20260725-01',
      genotypeDefinitionId: 'definition-1',
      assessedAt: '2026-07-25T08:00:00.000Z',
      method: 'PCR + 凝胶电泳',
      status: 'committed',
      sourceAttachmentId: 'table-1',
      previewHash: 'preview-hash',
      previewRowCount: 24,
      committedAt: '2026-07-25T08:05:00.000Z',
      revision: 3,
      createdAt: '2026-07-25T08:00:00.000Z',
      updatedAt: '2026-07-25T08:05:00.000Z',
    })
    gatewayMock.listAttachments.mockResolvedValue([{
      id: 'gel-1',
      projectId,
      entityType: 'genotyping_batch',
      entityId: 'batch-1',
      fileName: 'gel-01.png',
      mediaType: 'image/png',
      sizeBytes: 1024,
      sha256: 'b'.repeat(64),
      version: 1,
      revision: 1,
      contentHref: '/attachments/gel-1/content',
      previewSupported: true,
      createdAt: '2026-07-25T08:01:00.000Z',
    }])
    const router = testRouter(`/animals?animal=${animal.id}&project_id=${projectId}`)
    await router.isReady()

    const wrapper = mount(AnimalsView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          Alert: { template: '<div><slot /><slot name="action" /></div>' },
          Button: { template: '<button><slot /></button>' },
          DataTable: true,
          Drawer: { template: '<div><slot /></div>' },
          DrawerContent: { template: '<div><slot name="header" /><slot /></div>' },
          Empty: true,
          Input: true,
          Select: true,
          Spin: { template: '<div><slot /></div>' },
          TabPane: { template: '<div><slot /></div>' },
          Tabs: { template: '<div><slot /></div>' },
          Tag: { template: '<span><slot /></span>' },
          Timeline: { template: '<div><slot /></div>' },
          TimelineItem: { template: '<div><slot /></div>' },
        },
      },
    })
    await flushPromises()

    expect(gatewayMock.getGenotypingBatchForRecord).not.toHaveBeenCalled()
    expect(gatewayMock.listGenotypingRecords).not.toHaveBeenCalled()
    await router.replace({ query: { ...router.currentRoute.value.query, tab: 'genotypes' } })
    await flushPromises()
    expect(gatewayMock.listGeneLoci).not.toHaveBeenCalled()
    expect(gatewayMock.getGenotypingBatchForRecord).toHaveBeenCalledWith('record-1', projectId)
    expect(gatewayMock.listAttachments).toHaveBeenCalledWith({
      entityType: 'genotyping_batch',
      entityId: 'batch-1',
      projectId,
    })
    expect(wrapper.text()).toContain('来源批次 PCR-20260725-01')
    expect(wrapper.text()).toContain('24 条记录')
    expect(wrapper.text()).toContain('gel-01.png')
  })

  it('offers a retry inside the detail error alert', async () => {
    gatewayMock.getAnimalDetail.mockReset()
      .mockRejectedValueOnce(new Error('读取小鼠详情失败'))
      .mockResolvedValue(detail)
    const router = testRouter(`/animals?animal=${animal.id}`)
    await router.isReady()

    const wrapper = mount(AnimalsView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          DataTable: true,
          Drawer: { template: '<div><slot /></div>' },
          DrawerContent: { template: '<div><slot name="header" /><slot /></div>' },
        },
      },
    })
    await flushPromises()

    const alert = wrapper.get('.detail-error')
    expect(alert.text()).toContain('读取小鼠详情失败')
    const retry = alert.findAll('button').find((button) => button.text() === '重试')
    expect(retry).toBeDefined()
    await retry!.trigger('click')
    await flushPromises()

    expect(gatewayMock.getAnimalDetail).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.detail-error').exists()).toBe(false)
  })

  it('closes the detail drawer when the animal leaves the URL (browser back)', async () => {
    const router = testRouter(`/animals?animal=${animal.id}&tab=samples`)
    await router.isReady()
    const wrapper = mount(AnimalsView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          DataTable: true,
          Drawer: { props: ['show'], template: '<div v-if="show" class="drawer-stub"><slot /></div>' },
          DrawerContent: { template: '<div><slot name="header" /><slot /></div>' },
        },
      },
    })
    await flushPromises()
    expect(wrapper.find('.drawer-stub').exists()).toBe(true)

    await router.replace('/animals')
    await flushPromises()

    expect(wrapper.find('.drawer-stub').exists()).toBe(false)
  })

  it('renders only the compact card list on narrow screens and grows it in batches', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 900px'), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    })) as typeof window.matchMedia
    try {
      gatewayMock.listAnimals.mockResolvedValue(Array.from({ length: 120 }, (_, index) => ({
        ...animal, id: `animal-${index}`, code: `M-${String(index).padStart(3, '0')}`,
      })))
      const router = testRouter('/animals')
      await router.isReady()
      const wrapper = mount(AnimalsView, {
        global: { plugins: [router], stubs: { PageHeader: true, DataTable: true } },
      })
      await flushPromises()

      expect(wrapper.find('.table-wrap').exists()).toBe(false)
      expect(wrapper.findAll('.animal-card')).toHaveLength(50)
      await wrapper.get('.mobile-more').trigger('click')
      expect(wrapper.findAll('.animal-card')).toHaveLength(100)
      expect(wrapper.get('.mobile-more').text()).toContain('20')
    } finally {
      window.matchMedia = matchMedia
    }
  })

  it('narrows the list with status and sex facets and counts each option', async () => {
    gatewayMock.listAnimals.mockResolvedValue([
      animal,
      { ...animal, id: 'animal-2', code: 'M-002', sex: 'male' },
      { ...animal, id: 'animal-3', code: 'M-003', sex: 'male', status: 'breeding' },
    ])
    const router = testRouter('/animals')
    await router.isReady()
    const wrapper = mount(AnimalsView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          DataTable: { props: ['data'], template: '<ul><li v-for="row in data" :key="row.id" class="row">{{ row.code }}</li></ul>' },
          Popover: { template: '<div><slot name="trigger" /><slot /></div>' },
        },
      },
    })
    await flushPromises()

    const [statusFacet, sexFacet] = wrapper.findAll('.facet-panel')
    expect(sexFacet!.findAll('.facet-option').map((option) => option.text())).toEqual(['雄2', '雌1', '未知0'])
    await sexFacet!.findAll('.facet-option')[0]!.trigger('click')
    expect(wrapper.findAll('.row').map((row) => row.text())).toEqual(['M-002', 'M-003'])

    const breeding = statusFacet!.findAll('.facet-option').find((option) => option.text().startsWith('繁育'))!
    expect(breeding.text()).toBe('繁育1')
    await breeding.trigger('click')
    expect(wrapper.findAll('.row').map((row) => row.text())).toEqual(['M-003'])
  })
})
