<script setup lang="ts">
import { usePersonalRefresh } from '@/services/personalSync'
import { computed, h, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Download, FileImage, Link2, Plus, Search, Upload } from '@lucide/vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NDataTable,
  NDatePicker,
  NDrawer,
  NDrawerContent,
  NEmpty,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NSelect,
  NSpin,
  NTabPane,
  NTabs,
  NTag,
  NTimeline,
  NTimelineItem,
  useMessage,
  type DataTableColumns,
} from 'naive-ui'
import { useIntersectionObserver, useMediaQuery } from '@vueuse/core'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useQueryTab } from '@/composables/useQueryTab'
import type {
  Animal,
  AnimalDetail,
  AnimalGenotype,
  AnimalMeasurement,
  AnimalStatus,
  GeneAllele,
  GeneLocus,
  GenotypeDefinition,
  GenotypingBatch,
  GenotypingRecord,
  GenotypingState,
  PedigreeRelation,
  ProjectAnimalAssignment,
  ProjectSummary,
} from '@/domain/models'
import { loadRegistry, nextDisplayId } from '@/services/registry'
import { currentGenotypingRecords } from '@/domain/genetics'
import { gateway, type AttachmentMetadata, type CageAvailability } from '@/services/gateway'
import {
  availableProjects,
  canManageBreeding,
  canManageProjectAnimals,
  canWriteAnimal,
  canWriteProjectData,
  currentProjectId,
  hasLabRegistryAccess,
} from '@/services/projectContext'
import FacetedFilter, { type FacetOption } from '@/components/FacetedFilter.vue'
import PageHeader from '@/components/PageHeader.vue'

const route = useRoute()
const router = useRouter()
const message = useMessage()

const animals = ref<Animal[]>([])
const cages = ref(new Map<string, string>())
const registrationCages = ref<CageAvailability[]>([])
const cageOptions = computed(() => registrationCages.value.map(cage => ({
  label: `${cage.code} · ${cage.section} · ${cage.occupied}/${cage.capacity}`,
  value: cage.id, disabled: cage.occupied >= cage.capacity,
})))
const usedRegistrationCodes = new Set<string>()
let registrationVersion = 0
const projects = ref<ProjectSummary[]>([])
const loading = ref(true)
const busy = ref(false)
const search = ref('')
const statusFacet = ref<string[]>([])
const sexFacet = ref<string[]>([])
const selected = ref<Animal | null>(null)
const detail = ref<AnimalDetail | null>(null)
const detailLoading = ref(false)
const detailError = ref('')
const detailTabs = ['timeline', 'genotypes', 'experiments', 'measurements', 'breeding', 'samples', 'attachments', 'audit'] as const
const detailTab = useQueryTab(detailTabs, 'timeline')
const showCreate = ref(false)
const continuousEntry = ref(false)
const assignOnCreate = ref(false)
const registrationCount = ref(0)
const lastRegistration = ref('')
const codeInput = ref<{ focus(): void; select(): void }>()
let registryRequest = 0
const directRecord = ref(false)
const directFailure = ref('')
const registrationDefinitionsLoading = ref(false)
const showSampleCreate = ref(false)
const sampleSaving = ref(false)
const geneticsLoading = ref(false)
const geneticsError = ref('')
let geneticsRequest = 0
let detailRequest = 0
const geneLoci = ref<GeneLocus[]>([])
const geneAlleles = ref<GeneAllele[]>([])
const genotypes = ref<AnimalGenotype[]>([])
const genotypeDefinitions = ref<GenotypeDefinition[]>([])
const genotypingRecords = ref<GenotypingRecord[]>([])
const genotypingBatchesByRecord = ref(new Map<string, GenotypingBatch>())
const genotypingBatchAttachments = ref(new Map<string, AttachmentMetadata[]>())
const genotypingBatchImageUrls = ref(new Map<string, string>())
const attachmentUploading = ref(false)
const attachmentDownloadingId = ref<string | null>(null)
const attachmentProjectId = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const selectedAnimalIds = ref<string[]>([])
const showProjectBatch = ref(false)
const projectBatchMode = ref<'assign' | 'remove'>('assign')
const projectBatchId = ref<string | null>(null)
const projectBatchReason = ref('')
const projectBatchAssignments = ref<ProjectAnimalAssignment[]>([])
const projectBatchLoading = ref(false)
const projectBatchSaving = ref(false)

const newAnimal = reactive({
  displayId: '',
  identifierScope: 'lab' as 'lab' | 'project',
  projectId: null as string | null,
  cageId: null as string | null,
  sex: 'unknown' as Animal['sex'],
  strain: '',
  birthDate: null as number | null,
  initialGenotypingRecords: [] as Array<{
    genotypeDefinitionId: string | null
    state: GenotypingState
    assessedAt: number | null
    method: string
    notes: string
  }>,
})
const newSample = reactive({
  projectId: null as string | null,
  experimentId: null as string | null,
  sampleType: '',
  quantity: null as number | null,
  unit: '',
  location: '',
  collectedAt: null as number | null,
})
const routeProjectId = computed(() => typeof route.query.project_id === 'string'
  ? route.query.project_id
  : undefined)
const projectId = computed(() => gateway.mode === 'remote'
  ? currentProjectId.value ?? routeProjectId.value
  : routeProjectId.value)
const accessContext = computed(() => projectId.value ? { projectId: projectId.value } : undefined)
const projectOnly = computed(() => gateway.mode === 'remote' && !hasLabRegistryAccess())
const animalWriteAllowed = computed(() => gateway.mode === 'local' || canWriteAnimal())
const assignmentTarget = computed(() => {
  const id = newAnimal.identifierScope === 'project' ? newAnimal.projectId : projectId.value
  return canManageProjectAnimals() && id ? projects.value.find(project => project.id === id) : undefined
})
watch(() => assignmentTarget.value?.id, () => { assignOnCreate.value = false })
const projectDataWriteAllowed = computed(() => gateway.mode === 'local' || canWriteProjectData())
const genotypeWriteAllowed = computed(() => gateway.mode === 'local' || canManageBreeding())
const projectBatchAvailable = computed(() => gateway.mode === 'remote'
  && canManageProjectAnimals()
  && !!gateway.listProjectAnimalAssignments
  && !!gateway.assignAnimalsToProject
  && !!gateway.removeAnimalsFromProject)

const statusMeta: Record<AnimalStatus, { label: string; type: 'default' | 'success' | 'info' | 'warning' }> = {
  active: { label: '在养', type: 'success' },
  breeding: { label: '繁育', type: 'info' },
  experiment: { label: '实验中', type: 'warning' },
  archived: { label: '已归档', type: 'default' },
}
const genotypingStateMeta: Record<GenotypingState, { label: string; type: 'default' | 'info' | 'success' | 'error' }> = {
  unknown: { label: '未知', type: 'default' },
  expected: { label: '预期', type: 'info' },
  confirmed: { label: '已确认', type: 'success' },
  rejected: { label: '已排除', type: 'error' },
}
const projectOptions = computed(() => projects.value.map((project) => ({ label: project.name, value: project.id })))
const genotypeDefinitionOptions = computed(() => genotypeDefinitions.value
  .filter((definition) => !definition.archivedAt)
  .map((definition) => ({ label: definition.name, value: definition.id })))
const registrationStateOptions = computed(() => [
  { label: '预期', value: 'expected' as GenotypingState },
  { label: '未知', value: 'unknown' as GenotypingState },
  { label: '已确认', value: 'confirmed' as GenotypingState, disabled: !genotypeWriteAllowed.value },
  { label: '已排除', value: 'rejected' as GenotypingState, disabled: !genotypeWriteAllowed.value },
])
const selectedProjectRefs = computed<ProjectSummary[]>(() => {
  if (!selected.value) return []
  const refs = selected.value.projectRefs?.length
    ? selected.value.projectRefs
    : projects.value.filter((project) => selected.value?.projectNames.includes(project.name))
  const unique = new Map(refs.map((project) => [project.id, project]))
  if (projectId.value) {
    const routeProject = projects.value.find((project) => project.id === projectId.value)
    if (routeProject) unique.set(routeProject.id, routeProject)
  }
  return [...unique.values()]
})
const selectedProjectOptions = computed(() => selectedProjectRefs.value.map((project) => ({
  label: project.name,
  value: project.id,
})))
const sampleExperimentOptions = computed(() => detail.value?.experiments
  .filter((record) => !newSample.projectId || record.projectId === newSample.projectId)
  .filter((record, index, records) => records.findIndex((item) => item.experimentId === record.experimentId) === index)
  .map((record) => ({ label: record.experimentName, value: record.experimentId })) ?? [])
const genotypeRows = computed(() => genotypes.value.map((genotype) => {
  const locus = geneLoci.value.find((candidate) => candidate.id === genotype.locusId)
  const first = geneAlleles.value.find((candidate) => candidate.id === genotype.allele1Id)
  const second = geneAlleles.value.find((candidate) => candidate.id === genotype.allele2Id)
  return {
    ...genotype,
    locusLabel: locus?.symbol ?? '未知位点',
    alleleLabel: `${first?.symbol ?? '?'} / ${second?.symbol ?? '?'}`,
  }
}))
const currentGenotypeRows = computed(() => currentGenotypingRecords(genotypingRecords.value)
  .map((record) => ({
    ...record,
    definitionLabel: genotypeDefinitions.value.find(
      (definition) => definition.id === record.genotypeDefinitionId,
    )?.name ?? record.genotypeDefinitionId,
    sourceBatch: genotypingBatchesByRecord.value.get(record.id),
  })))
const searched = computed(() => {
  const query = search.value.trim().toLowerCase()
  return query
    ? animals.value.filter((animal) => animal.code.toLowerCase().includes(query)
      || animal.genotype.toLowerCase().includes(query)
      || animal.strain.toLowerCase().includes(query)
      || animal.projectNames.some((project) => project.toLowerCase().includes(query)))
    : animals.value
})
const filtered = computed(() => searched.value.filter((animal) => (!statusFacet.value.length || statusFacet.value.includes(animal.status))
  && (!sexFacet.value.length || sexFacet.value.includes(animal.sex))))
// Facet counts follow the search text and the other facet, like a typical faceted filter.
const statusFacetOptions = computed<FacetOption[]>(() => Object.entries(statusMeta).map(([value, meta]) => ({
  value,
  label: meta.label,
  count: searched.value.filter((animal) => animal.status === value
    && (!sexFacet.value.length || sexFacet.value.includes(animal.sex))).length,
})))
const sexFacetOptions = computed<FacetOption[]>(() => (['male', 'female', 'unknown'] as const).map((value) => ({
  value,
  label: sexLabel(value),
  count: searched.value.filter((animal) => animal.sex === value
    && (!statusFacet.value.length || statusFacet.value.includes(animal.status))).length,
})))
// Mirror the 900px layout breakpoint so only one list layout is in the DOM.
const compactLayout = useMediaQuery('(max-width: 900px)')
const MOBILE_BATCH = 50
const mobileLimit = ref(MOBILE_BATCH)
const mobileAnimals = computed(() => filtered.value.slice(0, mobileLimit.value))
const mobileRemaining = computed(() => Math.max(0, filtered.value.length - mobileLimit.value))
const mobileSentinel = ref<HTMLElement | null>(null)
watch(filtered, () => { mobileLimit.value = MOBILE_BATCH })
useIntersectionObserver(mobileSentinel, ([entry]) => {
  if (entry?.isIntersecting && mobileRemaining.value) mobileLimit.value += MOBILE_BATCH
})
const projectBatchAssignmentByAnimal = computed(() => new Map(
  projectBatchAssignments.value.map((assignment) => [assignment.animalId, assignment]),
))
const projectBatchEligibleIds = computed(() => selectedAnimalIds.value.filter((animalId) => {
  const assigned = projectBatchAssignmentByAnimal.value.has(animalId)
  return projectBatchMode.value === 'assign' ? !assigned : assigned
}))
const projectBatchSkippedIds = computed(() => selectedAnimalIds.value.filter(
  (animalId) => !projectBatchEligibleIds.value.includes(animalId),
))

function sexLabel(sex: Animal['sex']) {
  return sex === 'male' ? '雄' : sex === 'female' ? '雌' : '未知'
}

function formatDate(value: number | null) {
  if (!value) return undefined
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatDateTime(value?: string) {
  if (!value) return '未记录'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MiB`
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GiB`
}

function formatMeasurement(measurement: AnimalMeasurement) {
  const value = measurement.value
  if (value.type === 'boolean') return value.value ? '是' : '否'
  return `${String(value.value)}${measurement.unit ? ` ${measurement.unit}` : ''}`
}

function pedigreeLabel(relation: PedigreeRelation) {
  if (relation.direction === 'offspring') return '后代'
  return relation.parentType === 'father' ? '父本' : relation.parentType === 'mother' ? '母本' : '父母'
}

function clearGenotypingBatchEvidence() {
  for (const url of genotypingBatchImageUrls.value.values()) URL.revokeObjectURL(url)
  genotypingBatchesByRecord.value = new Map()
  genotypingBatchAttachments.value = new Map()
  genotypingBatchImageUrls.value = new Map()
}

async function loadGenotypingBatchEvidence(records: GenotypingRecord[], request: number) {
  clearGenotypingBatchEvidence()
  if (!gateway.getGenotypingBatchForRecord) return
  const batches = new Map<string, GenotypingBatch>()
  const pairs = await Promise.all(records.map(async (record) => ({
    recordId: record.id,
    batch: await gateway.getGenotypingBatchForRecord?.(record.id, projectId.value),
  })))
  if (request !== geneticsRequest) return
  for (const pair of pairs) if (pair.batch) batches.set(pair.recordId, pair.batch)
  genotypingBatchesByRecord.value = batches
  if (!gateway.listAttachments) return
  const unique = new Map([...batches.values()].map((item) => [item.id, item]))
  const attachmentPairs = await Promise.all([...unique.values()].map(async (item) => ({
    batch: item,
    attachments: await gateway.listAttachments?.({
      entityType: 'genotyping_batch',
      entityId: item.id,
      projectId: item.projectId,
    }) ?? [],
  })))
  if (request !== geneticsRequest) return
  genotypingBatchAttachments.value = new Map(attachmentPairs.map((item) => [item.batch.id, item.attachments]))
  if (!gateway.downloadAttachment) return
  const urls = new Map<string, string>()
  await Promise.all(attachmentPairs.flatMap((item) => item.attachments
    .filter((attachment) => attachment.mediaType?.startsWith('image/'))
    .map(async (attachment) => {
      try {
        const blob = await gateway.downloadAttachment?.(attachment.id)
        if (blob && request === geneticsRequest) urls.set(attachment.id, URL.createObjectURL(blob))
      } catch {
        // The batch link and explicit download remain available if thumbnail creation fails.
      }
    })))
  if (request === geneticsRequest) genotypingBatchImageUrls.value = urls
  else for (const url of urls.values()) URL.revokeObjectURL(url)
}

function batchGelAttachments(batchId: string) {
  return (genotypingBatchAttachments.value.get(batchId) ?? [])
    .filter((attachment) => attachment.mediaType?.startsWith('image/'))
}

function resetGenetics() {
  geneticsRequest++
  geneticsLoading.value = false
  geneticsError.value = ''
  geneLoci.value = []
  geneAlleles.value = []
  genotypes.value = []
  genotypingRecords.value = []
  clearGenotypingBatchEvidence()
}

async function loadGenetics(animalId: string) {
  const request = ++geneticsRequest
  const scope = projectId.value
  geneticsLoading.value = true
  geneticsError.value = ''
  try {
    const [rows, definitions, recordRows] = await Promise.all([
      gateway.listGenotypes(animalId, scope),
      gateway.listGenotypeDefinitions(scope, true),
      gateway.listGenotypingRecords(animalId, scope),
    ])
    if (request !== geneticsRequest) return
    genotypeDefinitions.value = definitions
    genotypingRecords.value = recordRows
    // Only legacy rows reference alleles. The primary timeline needs none of
    // these calls, even in labs with hundreds of loci or large image batches.
    const ids = [...new Set(rows.map(row => row.locusId))]
    const [loci, alleleGroups] = await Promise.all([
      ids.length ? gateway.listGeneLoci(scope, true) : Promise.resolve([]),
      Promise.all(ids.map(id => gateway.listAlleles(id, scope, true))),
    ])
    if (request !== geneticsRequest) return
    geneLoci.value = loci
    geneAlleles.value = alleleGroups.flat()
    genotypes.value = rows
    await loadGenotypingBatchEvidence(currentGenotypingRecords(recordRows), request)
  } catch (error) {
    if (request === geneticsRequest) geneticsError.value = error instanceof Error ? error.message : '读取基因型失败'
  } finally {
    if (request === geneticsRequest) geneticsLoading.value = false
  }
}

// Pin evidence to the selected record. A late response cannot replace another
// animal's data or recreate a released image URL after the drawer is closed.
watch([detail, detailTab, projectId], ([record, tab]) => {
  resetGenetics()
  if (record && tab === 'genotypes' && selected.value) void loadGenetics(selected.value.id)
}, { flush: 'sync' })

async function hydrateSelected(animal: Animal, background = false) {
  const request = ++detailRequest
  selected.value = animal
  if (!background) detail.value = null
  detailError.value = ''
  detailLoading.value = !background
  try {
    const context = accessContext.value
    const record = gateway.getAnimalRecord
      ? gateway.getAnimalRecord(animal.id, directRecord.value ? undefined : cages.value, context)
      : Promise.all([
          gateway.getAnimal(animal.id, context), gateway.getAnimalDetail(animal.id, context),
        ]).then(([summary, detail]) => ({ summary, detail }))
    const response = await record
    const { summary, detail: result } = response
    if (request !== detailRequest || selected.value?.id !== animal.id) return
    if (directRecord.value && 'cageNames' in response && response.cageNames instanceof Map) {
      cages.value = new Map(response.cageNames)
    }
    if (summary) {
      selected.value = summary
      const index = animals.value.findIndex((candidate) => candidate.id === summary.id)
      if (index >= 0) animals.value[index] = summary
    }
    detail.value = result
    if (background) return
    attachmentProjectId.value = projectId.value
      ?? selectedProjectRefs.value[0]?.id
      ?? null
  } catch (error) {
    if (request === detailRequest && selected.value?.id === animal.id) {
      detailError.value = error instanceof Error ? error.message : '读取小鼠详情失败'
      message.error(detailError.value)
    }
  } finally {
    if (request === detailRequest && selected.value?.id === animal.id) detailLoading.value = false
  }
}

function openAnimal(animal: Animal) {
  void hydrateSelected(animal)
  const query: LocationQueryRaw = { ...route.query, animal: animal.id }
  delete query.tab
  void router.replace({ query })
}

function closeAnimal() {
  selected.value = null
  detail.value = null
  detailError.value = ''
  const query = { ...route.query }
  delete query.animal
  delete query.tab
  void router.replace({ query })
}

const columns = computed<DataTableColumns<Animal>>(() => [
  ...(projectBatchAvailable.value ? [{ type: 'selection' as const, width: 42 }] : []),
  { title: '编号', key: 'code', width: 130, render: (row) => h('button', { class: 'table-link muri-id', onClick: () => openAnimal(row) }, row.code) },
  { title: '性别', key: 'sex', width: 70, render: (row) => sexLabel(row.sex) },
  { title: '品系', key: 'strain', minWidth: 130 },
  { title: '基因型', key: 'genotype', minWidth: 130, render: (row) => h(NTag, { size: 'small', bordered: false, type: row.genotype === '待确认' ? 'warning' : 'default' }, { default: () => row.genotype }) },
  { title: '当前笼位', key: 'cageId', width: 110, render: (row) => row.cageId ? (cages.value.get(row.cageId) ?? '未知') : '未分配' },
  { title: '状态', key: 'status', width: 100, render: (row) => h(NTag, { size: 'small', bordered: false, round: true, type: statusMeta[row.status].type }, { default: () => statusMeta[row.status].label }) },
  { title: '关联项目', key: 'projectNames', minWidth: 150, render: (row) => row.projectNames.join('、') || '未关联' },
  { title: '', key: 'actions', width: 70, render: (row) => h(NButton, { size: 'small', quaternary: true, onClick: () => openAnimal(row) }, { default: () => '查看' }) },
])

function updateSelectedAnimalIds(keys: Array<string | number>) {
  selectedAnimalIds.value = keys.map(String)
}

async function loadProjectBatchPreview() {
  if (!projectBatchId.value || !gateway.listProjectAnimalAssignments) {
    projectBatchAssignments.value = []
    return
  }
  projectBatchLoading.value = true
  try {
    projectBatchAssignments.value = await gateway.listProjectAnimalAssignments(projectBatchId.value)
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法生成项目分配预览')
    showProjectBatch.value = false
  } finally {
    projectBatchLoading.value = false
  }
}

async function openProjectBatch(mode: 'assign' | 'remove') {
  if (!selectedAnimalIds.value.length) return
  if (selectedAnimalIds.value.length > 100) {
    message.warning('单次批量操作最多选择 100 只动物')
    return
  }
  projectBatchMode.value = mode
  projectBatchId.value = mode === 'remove'
    ? projectId.value ?? null
    : projectId.value ?? projects.value[0]?.id ?? null
  projectBatchReason.value = ''
  showProjectBatch.value = true
  await loadProjectBatchPreview()
}

async function confirmProjectBatch() {
  const targetProjectId = projectBatchId.value
  if (!targetProjectId || !projectBatchEligibleIds.value.length) return
  projectBatchSaving.value = true
  try {
    if (projectBatchMode.value === 'assign' && gateway.assignAnimalsToProject) {
      await gateway.assignAnimalsToProject(
        targetProjectId,
        projectBatchEligibleIds.value,
        projectBatchReason.value.trim() || undefined,
      )
    } else if (projectBatchMode.value === 'remove' && gateway.removeAnimalsFromProject) {
      await gateway.removeAnimalsFromProject(
        targetProjectId,
        projectBatchEligibleIds.value.map((animalId) => {
          const assignment = projectBatchAssignmentByAnimal.value.get(animalId)!
          return { assignmentId: assignment.id, expectedRevision: assignment.revision }
        }),
      )
    }
    const completed = projectBatchEligibleIds.value.length
    showProjectBatch.value = false
    selectedAnimalIds.value = []
    await load()
    message.success(projectBatchMode.value === 'assign'
      ? `已将 ${completed} 只动物分配到项目`
      : `已从项目移除 ${completed} 只动物`)
  } catch (error) {
    message.error(error instanceof Error ? error.message : '批量项目操作失败')
  } finally {
    projectBatchSaving.value = false
  }
}

async function load(afterWrite = false, background = false) {
  const request = ++registryRequest
  if (!background) loading.value = true
  directFailure.value = ''
  const target = route.query.animal
  try {
    // For a link from a cage, the assistant or quick search, defer the list
    // until the user closes the record. Never show partial registry totals.
    if (!background && !afterWrite && typeof target === 'string' && target && gateway.getAnimalRecord) {
      directRecord.value = true
      detailRequest++
      selected.value = null
      detail.value = null
      detailError.value = ''
      detailLoading.value = false
      const record = await gateway.getAnimalRecord(target, undefined, accessContext.value)
      if (request !== registryRequest || target !== route.query.animal) return
      projects.value = availableProjects.value
      cages.value = new Map(record.cageNames)
      selected.value = record.summary
      detail.value = record.detail
      attachmentProjectId.value = projectId.value ?? selectedProjectRefs.value[0]?.id ?? null
      return
    }
    directRecord.value = false
    const [{ animals: animalRows, cages: cageRows }, projectRows] = await Promise.all([
      loadRegistry(gateway, accessContext.value),
      gateway.listProjects(),
    ])
    if (request !== registryRequest) return
    animals.value = animalRows
    projects.value = projectRows
    cages.value = new Map(cageRows.map((cage) => [cage.id, cage.code]))
    if (showCreate.value) for (const animal of animalRows) usedRegistrationCodes.add(animal.code)
    openFromQuery(route.query.animal)
  } catch (error) {
    if (request !== registryRequest) return
    if (directRecord.value) directFailure.value = '未能打开这条动物档案，请核对项目和访问权限。'
    else if (afterWrite) message.warning('已登记，列表刷新失败。请刷新页面，不必重复登记。')
    else message.error(error instanceof Error ? error.message : '读取动物列表失败')
  } finally {
    if (request === registryRequest) loading.value = false
  }
}

function resetRegistrationForm() {
  Object.assign(newAnimal, {
    displayId: '',
    identifierScope: projectOnly.value ? 'project' : 'lab',
    projectId: projectOnly.value ? projectId.value ?? null : null,
    cageId: null,
    sex: 'unknown', strain: '', birthDate: null,
    initialGenotypingRecords: [],
  })
}

async function refreshRegistrationCages(version: number) {
  try {
    const availability = await gateway.cageAvailability()
    if (version === registrationVersion) registrationCages.value = availability
  } catch {
    if (version !== registrationVersion) return
    registrationCages.value = []
    message.warning('暂时无法读取笼位容量，可先登记后转笼。')
  }
}

async function openCreate() {
  if (showCreate.value || !animalWriteAllowed.value) return
  const version = ++registrationVersion
  usedRegistrationCodes.clear()
  for (const animal of animals.value) usedRegistrationCodes.add(animal.code)
  registrationCages.value = []
  registrationCount.value = 0
  lastRegistration.value = ''
  continuousEntry.value = false
  assignOnCreate.value = false
  resetRegistrationForm()
  showCreate.value = true
  registrationDefinitionsLoading.value = true
  genotypeDefinitions.value = []
  void refreshRegistrationCages(version)
  try {
    const definitions = await gateway.listGenotypeDefinitions(projectId.value)
    if (version === registrationVersion) genotypeDefinitions.value = definitions
  } catch (error) {
    if (version === registrationVersion) message.error(error instanceof Error ? error.message : '读取基因型定义失败')
  } finally {
    if (version === registrationVersion) registrationDefinitionsLoading.value = false
  }
}

function addInitialGenotypingRecord() {
  newAnimal.initialGenotypingRecords.push({
    genotypeDefinitionId: null,
    state: 'expected',
    assessedAt: null,
    method: '',
    notes: '',
  })
}

function removeInitialGenotypingRecord(index: number) {
  newAnimal.initialGenotypingRecords.splice(index, 1)
}

function availableDefinitionOptions(index: number) {
  const selectedElsewhere = new Set(newAnimal.initialGenotypingRecords
    .filter((_, candidateIndex) => candidateIndex !== index)
    .map((record) => record.genotypeDefinitionId)
    .filter((id): id is string => !!id))
  return genotypeDefinitionOptions.value.map((option) => ({
    ...option,
    disabled: selectedElsewhere.has(option.value),
  }))
}

async function createAnimal() {
  if (busy.value || !animalWriteAllowed.value) return
  if (!newAnimal.displayId.trim()) {
    message.warning('请输入小鼠编号')
    return
  }
  if (newAnimal.identifierScope === 'project' && !newAnimal.projectId) {
    message.warning('项目编号范围必须选择项目')
    return
  }
  const initialRecords = newAnimal.initialGenotypingRecords
  if (initialRecords.some((record) => !record.genotypeDefinitionId)) {
    message.warning('请选择每条初始基因型的定义')
    return
  }
  const definitionIds = initialRecords.map((record) => record.genotypeDefinitionId as string)
  if (new Set(definitionIds).size !== definitionIds.length) {
    message.warning('同一基因型定义不能重复选择')
    return
  }
  if (initialRecords.some((record) =>
    (record.state === 'confirmed' || record.state === 'rejected') && !record.assessedAt)) {
    message.warning('已确认或已排除的结果必须填写检测时间')
    return
  }
  if (!genotypeWriteAllowed.value && initialRecords.some((record) =>
    record.state === 'confirmed' || record.state === 'rejected')) {
    message.warning('当前权限只能登记预期或未知状态')
    return
  }
  const version = registrationVersion
  const assignedProjectId = assignOnCreate.value ? assignmentTarget.value?.id : undefined
  busy.value = true
  try {
    const created = await gateway.createAnimal({
      displayId: newAnimal.displayId.trim(),
      identifierScope: newAnimal.identifierScope,
      projectId: newAnimal.identifierScope === 'project' ? newAnimal.projectId ?? undefined : undefined,
      cageId: newAnimal.cageId ?? undefined,
      assignmentProjectId: assignedProjectId,
      sex: newAnimal.sex,
      strain: newAnimal.strain.trim(),
      birthDate: formatDate(newAnimal.birthDate),
      initialGenotypingRecords: initialRecords.map((record) => ({
        genotypeDefinitionId: record.genotypeDefinitionId as string,
        state: record.state,
        assessedAt: record.assessedAt ? new Date(record.assessedAt).toISOString() : undefined,
        method: record.method.trim() || undefined,
        notes: record.notes.trim() || undefined,
      })),
    })
    if (registrationVersion !== version) return
    if (continuousEntry.value) {
      registrationCount.value++
      lastRegistration.value = created.code
      usedRegistrationCodes.add(created.code)
      newAnimal.displayId = nextDisplayId(created.code, usedRegistrationCodes)
      newAnimal.sex = 'unknown'
      newAnimal.birthDate = null
      newAnimal.initialGenotypingRecords = []
      // The server enforces capacity atomically. Update the hint immediately
      // and refresh the whole scoped registry once when this dialog closes.
      const cage = registrationCages.value.find(item => item.id === created.cageId)
      if (cage) cage.occupied++
      if (newAnimal.cageId && (!cage || cage.occupied >= cage.capacity)) {
        newAnimal.cageId = null
        message.info('原笼位已满或不可用，请重新选择。')
      }
      busy.value = false
      await nextTick()
      codeInput.value?.focus()
      codeInput.value?.select()
      return
    }
    showCreate.value = false
    if (!registrationCount.value) await load(true)
    if (projectId.value && assignedProjectId !== projectId.value) {
      message.success(`已登记小鼠 ${created.code}，未加入当前项目。可在全实验室动物档案中查看。`)
    } else {
      message.success(`已登记小鼠 ${created.code}`)
    }
  } catch (error) {
    if (version !== registrationVersion) return
    message.error(error instanceof Error ? error.message : '登记失败')
    if (newAnimal.cageId) await refreshRegistrationCages(version)
  } finally {
    busy.value = false
  }
}

function openSampleCreate() {
  if (!selected.value) return
  Object.assign(newSample, {
    projectId: projectId.value ?? selectedProjectRefs.value[0]?.id ?? null,
    experimentId: null,
    sampleType: '',
    quantity: null,
    unit: '',
    location: '',
    collectedAt: Date.now(),
  })
  showSampleCreate.value = true
}

async function createSample() {
  if (!selected.value || !newSample.projectId || !newSample.sampleType.trim()) {
    message.warning('请选择项目并填写样本类型')
    return
  }
  if (newSample.quantity != null && !newSample.unit.trim()) {
    message.warning('填写数量时必须填写单位')
    return
  }
  sampleSaving.value = true
  try {
    await gateway.createAnimalSample({
      animalId: selected.value.id,
      projectId: newSample.projectId,
      experimentId: newSample.experimentId ?? undefined,
      sampleType: newSample.sampleType.trim(),
      quantity: newSample.quantity ?? undefined,
      unit: newSample.unit.trim() || undefined,
      location: newSample.location.trim() || undefined,
      collectedAt: newSample.collectedAt ? new Date(newSample.collectedAt).toISOString() : undefined,
    })
    showSampleCreate.value = false
    await hydrateSelected(selected.value)
    detailTab.value = 'samples'
    message.success('样本已登记')
  } catch (error) {
    message.error(error instanceof Error ? error.message : '登记样本失败')
  } finally {
    sampleSaving.value = false
  }
}

function chooseAttachment() {
  if (!gateway.uploadAttachment) {
    message.warning('当前运行模式未提供附件上传')
    return
  }
  fileInput.value?.click()
}

async function uploadAttachment(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || !selected.value || !gateway.uploadAttachment) return
  attachmentUploading.value = true
  try {
    await gateway.uploadAttachment({
      entityType: 'animal',
      entityId: selected.value.id,
      projectId: attachmentProjectId.value ?? undefined,
      fileName: file.name,
      mediaType: file.type || undefined,
      content: file,
    })
    await hydrateSelected(selected.value)
    detailTab.value = 'attachments'
    message.success(`已上传 ${file.name}`)
  } catch (error) {
    message.error(error instanceof Error ? error.message : '附件上传失败')
  } finally {
    attachmentUploading.value = false
    input.value = ''
  }
}

async function downloadAttachment(id: string, fileName: string) {
  if (!gateway.downloadAttachment) {
    message.warning('当前运行模式未提供附件下载')
    return
  }
  attachmentDownloadingId.value = id
  try {
    const blob = await gateway.downloadAttachment(id)
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch (error) {
    message.error(error instanceof Error ? error.message : '附件下载失败')
  } finally {
    attachmentDownloadingId.value = null
  }
}

function openBreeding() {
  if (!selected.value) return
  const query: LocationQueryRaw = { ...route.query, animal: selected.value.id }
  delete query.tab
  void router.push({ name: 'breeding', query })
}

function openRelatedAnimal(relation: PedigreeRelation) {
  if (directRecord.value) {
    void router.replace({ query: { ...route.query, animal: relation.relatedAnimal.id, tab: undefined } })
    return
  }
  const animal = animals.value.find((item) => item.id === relation.relatedAnimal.id)
  if (animal) openAnimal(animal)
}

function openFromQuery(value: unknown) {
  if (typeof value !== 'string') {
    // The animal left the URL (browser back or an outside link): close without rewriting history.
    if (selected.value) {
      selected.value = null
      detail.value = null
      detailError.value = ''
    }
    return
  }
  if (selected.value?.id === value) return
  const animal = animals.value.find((item) => item.id === value)
  if (animal) void hydrateSelected(animal)
}

watch(showCreate, (visible) => {
  if (visible) return
  registrationVersion++
  usedRegistrationCodes.clear()
  registrationCages.value = []
  resetRegistrationForm()
  if (registrationCount.value) void load(true)
})
watch(projectId, () => {
  registrationVersion++
  showCreate.value = false
  resetRegistrationForm()
  animals.value = []
  cages.value = new Map()
  selected.value = null
  detail.value = null
}, { flush: 'sync' })
watch(() => route.query.animal, value => {
  if (directRecord.value) {
    if (typeof value !== 'string') openFromQuery(value)
    void load()
  } else openFromQuery(value)
})
watch(projectId, () => void load())
watch(() => newAnimal.identifierScope, (scope) => {
  if (scope === 'lab') newAnimal.projectId = null
})
watch(() => newSample.projectId, () => { newSample.experimentId = null })
watch(projectBatchId, () => {
  if (showProjectBatch.value) void loadProjectBatchPreview()
})
function handleEntryAction(action: unknown) {
  if (action !== 'register' || !animalWriteAllowed.value) return
  void openCreate()
  const { action: _action, ...query } = route.query
  void router.replace({ path: route.path, query })
}
watch(() => route.query.action, handleEntryAction)
usePersonalRefresh(async () => {
  if (!directRecord.value) await load(false, true)
  if (selected.value) await hydrateSelected(selected.value, true)
}, () => busy.value || loading.value || detailLoading.value || attachmentUploading.value
  || showProjectBatch.value || showSampleCreate.value)
onMounted(() => { void load(); handleEntryAction(route.query.action) })
onBeforeUnmount(() => { registryRequest++; registrationVersion++; detailRequest++; resetGenetics() })
</script>

<template>
  <div class="page animals-page">
    <PageHeader title="动物档案" section="动物管理" description="查看动物身份、当前笼位、实验数据和时间线。">
      <template #actions>
        <n-button v-if="animalWriteAllowed && !directRecord" type="primary" @click="openCreate"><template #icon><Plus :size="17" /></template>新增小鼠</n-button>
      </template>
    </PageHeader>

    <section v-if="directRecord" class="direct-record surface" role="status">
      <span>{{ directFailure || (loading ? '正在读取动物档案…' : selected?.code) }}</span>
      <n-button v-if="directFailure" size="small" @click="load()">重试</n-button>
      <n-button size="small" secondary @click="closeAnimal">查看动物列表</n-button>
    </section>
    <template v-else>
    <section class="summary-row">
      <div class="surface"><span>在养动物</span><strong>{{ animals.filter((animal) => animal.status !== 'archived').length }}</strong></div>
      <div class="surface"><span>实验中</span><strong>{{ animals.filter((animal) => animal.status === 'experiment').length }}</strong></div>
      <div class="surface attention"><span>待确认基因型</span><strong>{{ animals.filter((animal) => animal.genotype === '待确认').length }}</strong></div>
    </section>

    <section class="toolbar surface">
      <n-input v-model:value="search" clearable placeholder="搜索编号、品系、基因型或项目"><template #prefix><Search :size="16" /></template></n-input>
      <div class="facets">
        <FacetedFilter v-model="statusFacet" label="状态" :options="statusFacetOptions" />
        <FacetedFilter v-model="sexFacet" label="性别" :options="sexFacetOptions" />
      </div>
      <span>{{ filtered.length }} 条记录</span>
    </section>

    <section v-if="!compactLayout" class="surface table-wrap">
      <n-data-table :columns="columns" :data="filtered" :loading="loading" :row-key="(row: Animal) => row.id" :checked-row-keys="selectedAnimalIds" :bordered="false" :single-line="false" :pagination="{ pageSize: 12 }" @update:checked-row-keys="updateSelectedAnimalIds" />
    </section>

    <section v-else class="mobile-list" aria-label="小鼠卡片列表">
      <button v-for="animal in mobileAnimals" :key="animal.id" type="button" class="animal-card surface" :aria-label="`查看动物 ${animal.code}`" @click="openAnimal(animal)">
        <div class="card-title"><span><n-checkbox v-if="projectBatchAvailable" :checked="selectedAnimalIds.includes(animal.id)" @click.stop @update:checked="(checked: boolean) => selectedAnimalIds = checked ? [...selectedAnimalIds, animal.id] : selectedAnimalIds.filter((id) => id !== animal.id)" /><strong class="muri-id">{{ animal.code }}</strong></span><n-tag :type="statusMeta[animal.status].type" size="small" round :bordered="false">{{ statusMeta[animal.status].label }}</n-tag></div>
        <div class="card-grid"><span>性别</span><b>{{ sexLabel(animal.sex) }}</b><span>基因型</span><b>{{ animal.genotype }}</b><span>笼位</span><b>{{ animal.cageId ? cages.get(animal.cageId) : '未分配' }}</b></div>
        <small>{{ animal.strain }} · {{ animal.projectNames.join('、') || '未关联项目' }}</small>
      </button>
      <n-empty v-if="!loading && !filtered.length" description="没有匹配的小鼠" />
      <button v-if="mobileRemaining" ref="mobileSentinel" type="button" class="mobile-more" @click="mobileLimit += MOBILE_BATCH">
        显示更多（剩余 {{ mobileRemaining }} 只）
      </button>
    </section>

    </template>
    <transition name="selection">
      <div v-if="projectBatchAvailable && selectedAnimalIds.length" class="selection-bar">
        <span>已选择 <strong>{{ selectedAnimalIds.length }}</strong> 只动物</span>
        <n-button quaternary size="small" @click="selectedAnimalIds = []">取消</n-button>
        <n-button secondary size="small" @click="openProjectBatch('assign')">分配到项目</n-button>
        <n-button v-if="projectId" secondary size="small" type="warning" @click="openProjectBatch('remove')">从当前项目移除</n-button>
      </div>
    </transition>

    <n-modal v-model:show="showProjectBatch" preset="card" :title="projectBatchMode === 'assign' ? '批量分配到项目' : '批量从项目移除'" class="dialog-card animal-dialog" :bordered="false">
      <n-spin :show="projectBatchLoading">
        <n-form label-placement="top">
          <n-form-item label="目标项目" required>
            <n-select v-model:value="projectBatchId" :disabled="projectBatchMode === 'remove'" filterable :options="projectOptions" placeholder="选择项目" />
          </n-form-item>
          <n-form-item v-if="projectBatchMode === 'assign'" label="分配原因">
            <n-input v-model:value="projectBatchReason" type="textarea" :maxlength="2000" show-count placeholder="可选；会进入正式审计记录" />
          </n-form-item>
        </n-form>
        <section class="batch-preview">
          <div><span>已选择</span><strong>{{ selectedAnimalIds.length }}</strong></div>
          <div class="eligible"><span>{{ projectBatchMode === 'assign' ? '可分配' : '可移除' }}</span><strong>{{ projectBatchEligibleIds.length }}</strong></div>
          <div><span>{{ projectBatchMode === 'assign' ? '已在项目中' : '不在项目中' }}</span><strong>{{ projectBatchSkippedIds.length }}</strong></div>
        </section>
        <n-alert v-if="projectBatchSkippedIds.length" type="info" :show-icon="false">
          {{ projectBatchSkippedIds.length }} 只动物属于无变化项，将被跳过；正式写入仍以一个原子批次完成。
        </n-alert>
        <n-alert v-if="projectBatchMode === 'remove'" type="warning" :show-icon="false">
          移除只撤销项目访问关系，不删除动物、实验历史或正式审计。
        </n-alert>
      </n-spin>
      <template #footer><div class="dialog-actions"><n-button @click="showProjectBatch = false">取消</n-button><n-button :type="projectBatchMode === 'remove' ? 'warning' : 'primary'" :disabled="!projectBatchId || !projectBatchEligibleIds.length" :loading="projectBatchSaving" @click="confirmProjectBatch">确认{{ projectBatchMode === 'assign' ? '分配' : '移除' }}</n-button></div></template>
    </n-modal>

    <n-modal v-model:show="showCreate" preset="card" title="登记小鼠" class="dialog-card registration-dialog" :bordered="false" :mask-closable="false" :closable="!busy" :close-on-esc="!busy">
      <n-alert v-if="continuousEntry && registrationCount" type="success" :show-icon="false" role="status">
        本次已登记 {{ registrationCount }} 只，上一只为 {{ lastRegistration }}。请核对下一只的编号和个体信息。
      </n-alert>
      <n-form label-placement="top" :disabled="busy" @submit.prevent="createAnimal">
        <div class="form-grid">
          <n-form-item label="显示编号" required><n-input ref="codeInput" v-model:value="newAnimal.displayId" :maxlength="64" :disabled="busy" placeholder="例如 M-26001" /></n-form-item>
          <n-form-item label="性别"><n-select v-model:value="newAnimal.sex" :options="[{label:'雄',value:'male'},{label:'雌',value:'female'},{label:'未知',value:'unknown'}]" /></n-form-item>
        </div>
        <div class="form-grid">
          <n-form-item label="编号范围" required><n-select v-model:value="newAnimal.identifierScope" :disabled="projectOnly || busy" :options="[{label:'实验室内唯一',value:'lab'},{label:'项目内唯一',value:'project'}]" /></n-form-item>
          <n-form-item v-if="newAnimal.identifierScope === 'project'" label="科研项目" required><n-select v-model:value="newAnimal.projectId" :disabled="projectOnly || busy" filterable :options="projectOptions" placeholder="选择项目" /></n-form-item>
          <n-form-item v-else label="适用范围"><n-input value="整个实验室" disabled /></n-form-item>
        </div>
        <div class="form-grid">
          <n-form-item label="品系"><n-input v-model:value="newAnimal.strain" placeholder="例如 C57BL/6J" /></n-form-item>
          <n-form-item label="出生日期"><n-date-picker v-model:value="newAnimal.birthDate" type="date" clearable /></n-form-item>
        </div>
        <n-form-item v-if="animalWriteAllowed" label="初始笼位"><n-select v-model:value="newAnimal.cageId" clearable filterable :options="cageOptions" placeholder="可稍后转笼" /></n-form-item>
        <div class="continuous-entry">
          <n-checkbox v-if="assignmentTarget" v-model:checked="assignOnCreate" :disabled="busy">
            同时加入项目「{{ assignmentTarget.name }}」
          </n-checkbox>
          <small v-if="assignmentTarget">勾选后项目成员可见。编号范围本身不授予访问权限。</small>
          <n-checkbox v-model:checked="continuousEntry" :disabled="busy">连续登记</n-checkbox>
          <small>保留品系、笼位和编号范围，建议下一个编号。每只单独确认。</small>
        </div>
        <section class="initial-genetics">
          <header>
            <div><strong>初始基因型（可选）</strong><span>可选择已有的基因型定义，也可以稍后补录。</span></div>
            <n-button size="small" secondary :disabled="busy || registrationDefinitionsLoading || !genotypeDefinitionOptions.length" @click="addInitialGenotypingRecord"><template #icon><Plus :size="15" /></template>添加</n-button>
          </header>
          <n-spin :show="registrationDefinitionsLoading">
            <n-alert v-if="!registrationDefinitionsLoading && !genotypeDefinitionOptions.length" type="info" :show-icon="false">暂时没有可用定义。你可以先完成登记，再到繁育管理中添加。</n-alert>
            <article v-for="(record, index) in newAnimal.initialGenotypingRecords" :key="index" class="initial-genetics-row">
              <div class="form-grid">
                <n-form-item label="基因型定义" required><n-select v-model:value="record.genotypeDefinitionId" filterable :options="availableDefinitionOptions(index)" placeholder="选择既有定义" /></n-form-item>
                <n-form-item label="状态" required><n-select v-model:value="record.state" :options="registrationStateOptions" /></n-form-item>
              </div>
              <div class="form-grid">
                <n-form-item :label="record.state === 'confirmed' || record.state === 'rejected' ? '检测时间（必填）' : '检测时间'">
                  <n-date-picker v-model:value="record.assessedAt" type="datetime" clearable />
                </n-form-item>
                <n-form-item label="方法"><n-input v-model:value="record.method" placeholder="例如 PCR，可选" /></n-form-item>
              </div>
              <div class="initial-genetics-notes">
                <n-input v-model:value="record.notes" type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" placeholder="备注（可选）" />
                <n-button size="small" tertiary type="error" :disabled="busy" @click="removeInitialGenotypingRecord(index)">移除</n-button>
              </div>
            </article>
          </n-spin>
          <small v-if="!genotypeWriteAllowed">当前权限可登记“预期”或“未知”；“已确认/已排除”需要繁育管理权限。</small>
        </section>
      </n-form>
      <template #footer><div class="dialog-actions"><n-button :disabled="busy" @click="showCreate = false">{{ registrationCount ? '结束登记' : '取消' }}</n-button><n-button type="primary" :loading="busy" @click="createAnimal">{{ continuousEntry ? '登记并继续' : '登记小鼠' }}</n-button></div></template>
    </n-modal>

    <n-modal v-model:show="showSampleCreate" preset="card" title="登记样本" class="dialog-card animal-dialog" :bordered="false">
      <n-alert v-if="!selectedProjectOptions.length" type="warning" :show-icon="false">动物需先参与科研项目和实验，才能登记项目样本。</n-alert>
      <n-form label-placement="top">
        <div class="form-grid">
          <n-form-item label="科研项目" required><n-select v-model:value="newSample.projectId" :options="selectedProjectOptions" placeholder="选择动物已参与的项目" /></n-form-item>
          <n-form-item label="关联实验"><n-select v-model:value="newSample.experimentId" clearable :options="sampleExperimentOptions" placeholder="可选" /></n-form-item>
        </div>
        <div class="form-grid">
          <n-form-item label="样本类型" required><n-input v-model:value="newSample.sampleType" placeholder="例如 lung tissue" /></n-form-item>
          <n-form-item label="采集时间"><n-date-picker v-model:value="newSample.collectedAt" type="datetime" clearable /></n-form-item>
        </div>
        <div class="form-grid quantity-grid">
          <n-form-item label="数量"><n-input-number v-model:value="newSample.quantity" :min="0" clearable /></n-form-item>
          <n-form-item label="单位"><n-input v-model:value="newSample.unit" placeholder="例如 mg、μL" /></n-form-item>
        </div>
        <n-form-item label="保存位置"><n-input v-model:value="newSample.location" placeholder="例如 -80℃ A / Box 3 / A2" /></n-form-item>
      </n-form>
      <template #footer><div class="dialog-actions"><n-button @click="showSampleCreate = false">取消</n-button><n-button type="primary" :loading="sampleSaving" :disabled="!selectedProjectOptions.length" @click="createSample">确认登记</n-button></div></template>
    </n-modal>

    <input ref="fileInput" class="visually-hidden" type="file" @change="uploadAttachment">

    <n-drawer :show="!!selected" :width="680" placement="right" @update:show="(show: boolean) => !show && closeAnimal()">
      <n-drawer-content v-if="selected" closable :native-scrollbar="false">
        <template #header>
          <div class="detail-title">
            <div><strong class="muri-id">{{ selected.code }}</strong><span>{{ selected.strain }} · {{ selected.genotype }}</span></div>
            <n-tag :type="statusMeta[selected.status].type" round :bordered="false">{{ statusMeta[selected.status].label }}</n-tag>
          </div>
        </template>

        <div class="detail-summary">
          <div><span>性别</span><strong>{{ sexLabel(selected.sex) }}</strong></div>
          <div><span>出生日期</span><strong>{{ selected.birthDate || '未记录' }}</strong></div>
          <div><span>当前笼位</span><strong>{{ selected.cageId ? (cages.get(selected.cageId) ?? '未知') : '未分配' }}</strong></div>
          <div class="latest-weight">
            <span>最近体重
              <em v-if="selected.weight != null" :class="{ verified: selected.weightStatus === 'signed' }">
                {{ selected.weightStatus === 'signed' ? '已签署' : selected.weightStatus === 'draft' ? '未签署' : '状态未知' }}
              </em>
            </span>
            <strong v-if="selected.weight != null">{{ selected.weight }} {{ selected.weightUnit?.trim() || '单位未记录' }}</strong>
            <strong v-else>未记录</strong>
          </div>
        </div>

        <n-alert v-if="detailError" type="error" :show-icon="false" class="detail-error">
          <div class="detail-error-body">
            <span>{{ detailError }}</span>
            <n-button size="small" @click="hydrateSelected(selected)">重试</n-button>
          </div>
        </n-alert>

        <n-spin :show="detailLoading">
          <n-tabs v-model:value="detailTab" type="line">
            <n-tab-pane name="timeline" tab="时间线">
              <n-timeline v-if="detail?.timeline.length">
                <n-timeline-item v-for="event in detail.timeline" :key="event.id" :title="event.title" :time="formatDateTime(event.at)">
                  <p>{{ event.detail }}</p><small>{{ event.operator }}</small>
                </n-timeline-item>
              </n-timeline>
              <n-empty v-else-if="!detailLoading" description="暂无事件记录" />
            </n-tab-pane>

            <n-tab-pane name="genotypes" tab="基因型">
              <div class="tab-actions"><span>当前值按每个定义最新的未作废 Genetics v2 记录计算。</span><n-button size="small" secondary @click="openBreeding">管理 Genetics v2</n-button></div>
              <n-alert v-if="geneticsError" type="warning" :show-icon="false" class="detail-error">
                <div class="detail-error-body">
                  <span>{{ geneticsError }}</span>
                  <n-button size="small" @click="loadGenetics(selected.id)">重试</n-button>
                </div>
              </n-alert>
              <n-spin :show="geneticsLoading">
                <div v-if="currentGenotypeRows.length" class="record-list">
                  <article v-for="record in currentGenotypeRows" :key="record.id" class="record-card genotype-card">
                    <header>
                      <div><strong>{{ record.definitionLabel }}</strong><span>{{ formatDateTime(record.assessedAt) }}</span></div>
                      <n-tag size="small" :type="genotypingStateMeta[record.state].type" :bordered="false">{{ genotypingStateMeta[record.state].label }}</n-tag>
                    </header>
                    <dl><dt>方法</dt><dd>{{ record.method || '未记录' }}</dd><dt>备注</dt><dd>{{ record.notes || '无' }}</dd></dl>
                    <section v-if="record.sourceBatch" class="batch-provenance">
                      <header><Link2 :size="15" /><span><strong>来源批次 {{ record.sourceBatch.batchNumber }}</strong><small>{{ formatDateTime(record.sourceBatch.assessedAt) }} · {{ record.sourceBatch.previewRowCount ?? 0 }} 条记录</small></span><n-tag size="tiny" type="success" :bordered="false">已溯源</n-tag></header>
                      <div v-if="batchGelAttachments(record.sourceBatch.id).length" class="batch-gels">
                        <button v-for="attachment in batchGelAttachments(record.sourceBatch.id)" :key="attachment.id" type="button" @click="downloadAttachment(attachment.id, attachment.fileName)">
                          <img v-if="genotypingBatchImageUrls.get(attachment.id)" :src="genotypingBatchImageUrls.get(attachment.id)" :alt="attachment.fileName" />
                          <span v-else><FileImage :size="20" /></span>
                          <small>{{ attachment.fileName }}</small>
                        </button>
                      </div>
                      <small v-else>批次附件中暂未读取到胶图。</small>
                    </section>
                    <small>revision {{ record.revision }}</small>
                  </article>
                </div>
                <n-empty v-else-if="!geneticsLoading && !geneticsError" description="暂无有效 Genetics v2 当前记录" />
                <section v-if="genotypeRows.length" class="legacy-genotypes">
                  <header><strong>旧版 Genotype（只读）</strong><span>仅用于兼容历史数据，不再作为当前值或新写入入口。</span></header>
                  <div class="record-list">
                  <article v-for="genotype in genotypeRows" :key="genotype.id" class="record-card genotype-card">
                    <header><div><strong>{{ genotype.locusLabel }}</strong><span>{{ formatDateTime(genotype.assessedAt) }}</span></div><n-tag size="small" :bordered="false">{{ genotype.alleleLabel }}</n-tag></header>
                    <small>revision {{ genotype.revision }}</small>
                  </article>
                  </div>
                </section>
              </n-spin>
            </n-tab-pane>

            <n-tab-pane name="experiments" tab="实验">
              <div v-if="detail?.experiments.length" class="record-list">
                <article v-for="record in detail.experiments" :key="record.participationId" class="record-card">
                  <header><div><strong>{{ record.experimentName }}</strong><span>{{ record.projectName }}</span></div><n-tag size="small" :bordered="false">{{ record.participationStatus }}</n-tag></header>
                  <dl><dt>实验状态</dt><dd>{{ record.experimentStatus }}</dd><dt>分组</dt><dd>{{ record.cohortName || '未分组' }}</dd><dt>纳入时间</dt><dd>{{ formatDateTime(record.enrolledAt) }}</dd><dt>退出时间</dt><dd>{{ formatDateTime(record.exitedAt) }}</dd></dl>
                  <small>revision {{ record.revision }}</small>
                </article>
              </div>
              <n-empty v-else-if="!detailLoading" description="尚未参与实验" />
            </n-tab-pane>

            <n-tab-pane name="measurements" tab="测量">
              <div v-if="detail?.measurements.length" class="measurement-list">
                <article v-for="measurement in detail.measurements" :key="measurement.id" class="measurement-row">
                  <div><strong>{{ measurement.label }}</strong><span>{{ measurement.key }}</span></div>
                  <b>{{ formatMeasurement(measurement) }}</b>
                  <div class="measurement-meta"><span>{{ formatDateTime(measurement.measuredAt) }}</span><n-tag size="tiny" :type="measurement.status === 'signed' ? 'success' : 'warning'" :bordered="false">{{ measurement.status === 'signed' ? '已签署' : '草稿' }}</n-tag><small>revision {{ measurement.revision }}</small></div>
                </article>
              </div>
              <n-empty v-else-if="!detailLoading" description="暂无测量记录" />
            </n-tab-pane>

            <n-tab-pane name="breeding" tab="繁育">
              <div class="tab-actions"><span>谱系来自双向父母/后代关系查询。</span><n-button v-if="!projectOnly" size="small" secondary @click="openBreeding">管理谱系</n-button></div>
              <div v-if="detail?.pedigree.length" class="relation-list">
                <button v-for="relation in detail.pedigree" :key="relation.id" type="button" class="relation-row" @click="openRelatedAnimal(relation)">
                  <n-tag size="small" :type="relation.direction === 'parent' ? 'info' : 'success'" :bordered="false">{{ pedigreeLabel(relation) }}</n-tag>
                  <span><strong>{{ relation.relatedAnimal.code }}</strong><small>{{ sexLabel(relation.relatedAnimal.sex) }} · {{ relation.relatedAnimal.strain || '未记录品系' }}</small></span>
                  <b>revision {{ relation.revision }}</b>
                </button>
              </div>
              <n-empty v-else-if="!detailLoading" description="尚未登记父母或后代关系" />
            </n-tab-pane>

            <n-tab-pane name="samples" tab="样本">
              <div class="tab-actions"><span>记录来源动物、项目、数量和位置。</span><n-button v-if="projectDataWriteAllowed" size="small" type="primary" :disabled="!selectedProjectOptions.length" @click="openSampleCreate"><template #icon><Plus :size="15" /></template>登记样本</n-button></div>
              <div v-if="detail?.samples.length" class="record-list">
                <article v-for="sample in detail.samples" :key="sample.id" class="record-card sample-card">
                  <header><div><strong>{{ sample.sampleType }}</strong><span>{{ projects.find((project) => project.id === sample.projectId)?.name || sample.projectId }}</span></div><n-tag size="small" :bordered="false">{{ sample.quantity == null ? '未记录数量' : `${sample.quantity} ${sample.unit || ''}` }}</n-tag></header>
                  <dl><dt>采集时间</dt><dd>{{ formatDateTime(sample.collectedAt) }}</dd><dt>保存位置</dt><dd>{{ sample.location || '未记录' }}</dd><dt>关联实验</dt><dd>{{ detail.experiments.find((record) => record.experimentId === sample.experimentId)?.experimentName || sample.experimentId || '未关联' }}</dd></dl>
                  <small>revision {{ sample.revision }}</small>
                </article>
              </div>
              <n-empty v-else-if="!detailLoading" description="暂无样本记录" />
            </n-tab-pane>

            <n-tab-pane name="attachments" tab="附件">
              <div class="tab-actions attachment-actions">
                <n-select v-if="selectedProjectOptions.length" v-model:value="attachmentProjectId" clearable size="small" :options="selectedProjectOptions" placeholder="实验室范围" />
                <span v-else>附件将关联到当前动物。</span>
                <n-button v-if="projectDataWriteAllowed" size="small" type="primary" :loading="attachmentUploading" :disabled="!gateway.uploadAttachment" @click="chooseAttachment"><template #icon><Upload :size="15" /></template>上传附件</n-button>
              </div>
              <div v-if="detail?.attachments.length" class="attachment-list">
                <article v-for="attachment in detail.attachments" :key="attachment.id" class="attachment-row">
                  <div><strong>{{ attachment.fileName }}</strong><span>{{ attachment.mediaType || 'application/octet-stream' }} · {{ formatBytes(attachment.sizeBytes) }}</span><small :title="attachment.sha256">SHA-256 {{ attachment.sha256.slice(0, 16) }}… · v{{ attachment.version }} · {{ formatDateTime(attachment.createdAt) }}</small></div>
                  <n-button size="small" secondary :loading="attachmentDownloadingId === attachment.id" :disabled="!gateway.downloadAttachment" @click="downloadAttachment(attachment.id, attachment.fileName)"><template #icon><Download :size="15" /></template>下载</n-button>
                </article>
              </div>
              <n-empty v-else-if="!detailLoading" description="暂无关联附件" />
            </n-tab-pane>

            <n-tab-pane name="audit" tab="审计">
              <n-alert v-if="detail && !detail.auditVisible" type="info" :show-icon="false">当前账号无权查看审计摘要。</n-alert>
              <template v-else>
                <section class="audit-section">
                  <h3>写入审计</h3>
                  <div v-if="detail?.audits.length" class="audit-list">
                    <article v-for="audit in detail.audits" :key="audit.id"><div><strong>{{ audit.action }}</strong><span>{{ audit.actor }} · {{ audit.source }}</span></div><div><span>{{ formatDateTime(audit.occurredAt) }}</span><small>{{ audit.revision == null ? 'revision 未提供' : `revision ${audit.revision}` }}</small></div><p v-if="audit.reason">{{ audit.reason }}</p></article>
                  </div>
                  <n-empty v-else-if="!detailLoading" size="small" description="暂无可见审计记录" />
                </section>
                <section class="audit-section provenance-section">
                  <h3>数据来源</h3>
                  <div v-if="detail?.provenance.length" class="provenance-list">
                    <article v-for="entry in detail.provenance" :key="entry.id"><n-tag size="small" :bordered="false">{{ entry.source }}</n-tag><div><strong>{{ entry.actor || '系统记录' }}</strong><span>{{ formatDateTime(entry.recordedAt) }}</span></div><small v-if="entry.requestId">request {{ entry.requestId }}</small></article>
                  </div>
                  <n-empty v-else-if="!detailLoading" size="small" description="暂无可见来源记录" />
                </section>
              </template>
            </n-tab-pane>
          </n-tabs>
        </n-spin>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<style scoped>
.direct-record { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 18px; }
.direct-record > span { margin-right: auto; overflow-wrap: anywhere; }
.continuous-entry { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 12px; background: var(--muri-surface-muted); border-radius: var(--muri-radius); margin-bottom: 14px; }
.continuous-entry small { color: var(--muri-text-secondary); line-height: 1.6; }
.registration-dialog :deep(.n-alert) { margin-bottom: 12px; }
.summary-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.summary-row > div { display: flex; align-items: center; justify-content: space-between; padding: 13px 16px; }
.summary-row span { color: var(--muri-text-secondary); }
.summary-row strong { font-size: 20px; }
.summary-row .attention strong { color: var(--muri-warning); }
.toolbar { display: grid; grid-template-columns: minmax(260px, 420px) auto 1fr; align-items: center; gap: 10px; margin-bottom: 12px; padding: 10px; }
.facets { display: flex; flex-wrap: wrap; gap: 8px; }
.toolbar > span { justify-self: end; padding-right: 5px; color: var(--muri-text-tertiary); font-size: 12px; }
.table-wrap { overflow: hidden; }
:deep(.table-link) { padding: 0; border: 0; color: var(--muri-primary); background: transparent; cursor: pointer; font-weight: 600; }
.mobile-list { display: flex; flex-direction: column; gap: 9px; }
.mobile-more { height: 40px; border: 1px dashed var(--muri-border-strong); border-radius: var(--muri-radius); color: var(--muri-text-secondary); background: transparent; font-size: 13px; cursor: pointer; }
.animal-card { padding: 13px; text-align: left; background: white; }
.card-title { display: flex; align-items: center; justify-content: space-between; margin-bottom: 9px; }
.card-title > span { display: flex; align-items: center; gap: 8px; }
.card-title strong { font-size: 16px; }
.card-grid { display: grid; grid-template-columns: auto 1fr auto 1fr auto 1fr; gap: 5px; color: var(--muri-text-tertiary); font-size: 12px; }
.card-grid b { color: var(--muri-text); font-weight: 500; }
.animal-card > small { display: block; margin-top: 8px; color: var(--muri-text-secondary); }
.dialog-card { width: min(700px, calc(100vw - 28px)); }
.selection-bar { position: fixed; z-index: 40; inset: auto 24px 22px calc(var(--muri-sidebar-width) + 24px); display: flex; width: fit-content; max-width: calc(100% - var(--muri-sidebar-width) - 48px); margin: auto; align-items: center; gap: 9px; padding: 9px 10px 9px 15px; border: 1px solid var(--muri-border-strong); border-radius: var(--muri-radius); background: white; box-shadow: var(--muri-shadow); }
.batch-preview { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
.batch-preview > div { display: flex; flex-direction: column; gap: 3px; padding: 11px; border-radius: var(--muri-radius-sm); background: var(--muri-surface-muted); }
.batch-preview span { color: var(--muri-text-tertiary); font-size: 12px; }
.batch-preview strong { font-size: 20px; }
.batch-preview .eligible strong { color: var(--muri-primary); }
.selection-enter-active,.selection-leave-active { transition: opacity var(--muri-transition-panel), transform var(--muri-transition-panel); }
.selection-enter-from,.selection-leave-to { opacity: 0; transform: translateY(8px); }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.quantity-grid { grid-template-columns: 2fr 1fr; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 9px; }
.initial-genetics { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--muri-border); }
.initial-genetics > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.initial-genetics > header > div { display: flex; flex-direction: column; }
.initial-genetics > header span, .initial-genetics > small { margin-top: 3px; color: var(--muri-text-tertiary); font-size: 11px; }
.initial-genetics-row { padding: 12px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); background: var(--muri-surface-muted); }
.initial-genetics-row + .initial-genetics-row { margin-top: 8px; }
.initial-genetics-notes { display: flex; align-items: flex-start; gap: 8px; }
.initial-genetics-notes .n-input { flex: 1; }
.detail-title { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px; }
.detail-title > div { display: flex; flex-direction: column; }
.detail-title strong { font-size: 18px; }
.detail-title span { margin-top: 2px; color: var(--muri-text-secondary); font-size: 12px; font-weight: 400; }
.detail-summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
.detail-summary > div { display: flex; padding: 10px; flex-direction: column; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); background: var(--muri-surface-muted); }
.detail-summary .latest-weight em { color: var(--muri-warning-text); margin-left: 4px; font-style: normal; }
.detail-summary .latest-weight .verified { color: var(--muri-success); }
.detail-summary .latest-weight strong { white-space: normal; overflow-wrap: anywhere; }
.detail-summary span { color: var(--muri-text-tertiary); font-size: 11px; }
.detail-summary strong { margin-top: 2px; overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.detail-error { margin-bottom: 12px; }
.detail-error-body { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
:deep(.n-tabs-nav-scroll-content) { min-width: max-content; }
:deep(.n-tab-pane) { min-height: 220px; padding-top: 13px; }
:deep(.n-timeline-item-content p) { margin: 4px 0; color: var(--muri-text-secondary); }
:deep(.n-timeline-item-content small) { color: var(--muri-text-tertiary); }
:deep(.n-empty) { min-height: 170px; justify-content: center; }
.tab-actions { display: flex; min-height: 34px; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.tab-actions > span { color: var(--muri-text-tertiary); font-size: 12px; }
.attachment-actions > .n-select { width: min(230px, 55%); }
.record-list, .measurement-list, .relation-list, .attachment-list, .audit-list, .provenance-list { display: flex; flex-direction: column; gap: 8px; }
.record-card { padding: 12px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); }
.record-card header { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.record-card header > div { display: flex; min-width: 0; flex-direction: column; }
.record-card header span { margin-top: 2px; color: var(--muri-text-tertiary); font-size: 11px; }
.record-card dl { display: grid; grid-template-columns: auto 1fr auto 1fr; gap: 4px 9px; margin: 10px 0 0; font-size: 12px; }
.record-card dt { color: var(--muri-text-tertiary); }
.record-card dd { margin: 0; overflow: hidden; text-overflow: ellipsis; }
.record-card > small { display: block; margin-top: 8px; color: var(--muri-text-tertiary); }
.batch-provenance { margin-top: 9px; padding: 9px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); background: var(--muri-surface-muted); }.batch-provenance > header { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 7px; }.batch-provenance > header svg { color: var(--muri-primary); }.batch-provenance > header span { display: flex; min-width: 0; flex-direction: column; }.batch-provenance > header small,.batch-provenance > small { color: var(--muri-text-tertiary); font-size: 11px; }.batch-gels { display: flex; overflow-x: auto; gap: 7px; margin-top: 8px; }.batch-gels button { display: flex; width: 105px; min-width: 105px; padding: 0; overflow: hidden; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); background: white; cursor: pointer; flex-direction: column; }.batch-gels img,.batch-gels button > span { display: grid; width: 100%; height: 65px; place-items: center; object-fit: cover; color: var(--muri-text-tertiary); background: var(--muri-surface-muted); }.batch-gels small { width: 100%; padding: 5px 6px; overflow: hidden; color: var(--muri-text-secondary); font-size: 11px; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.legacy-genotypes { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--muri-border); }
.legacy-genotypes > header { display: flex; flex-direction: column; margin-bottom: 9px; }
.legacy-genotypes > header span { margin-top: 2px; color: var(--muri-text-tertiary); font-size: 11px; }
.measurement-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; padding: 11px 12px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); }
.measurement-row > div:first-child { display: flex; flex-direction: column; }
.measurement-row > div:first-child span { color: var(--muri-text-tertiary); font-size: 11px; }
.measurement-row > b { align-self: center; color: var(--muri-primary); font-size: 14px; }
.measurement-meta { display: flex; grid-column: 1 / -1; align-items: center; gap: 8px; color: var(--muri-text-tertiary); font-size: 11px; }
.measurement-meta small { margin-left: auto; }
.relation-row { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px; padding: 10px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); background: white; text-align: left; cursor: pointer; }
.relation-row > span { display: flex; min-width: 0; flex-direction: column; }
.relation-row small { color: var(--muri-text-tertiary); }
.relation-row > b { color: var(--muri-text-tertiary); font-size: 11px; font-weight: 400; }
.attachment-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 12px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); }
.attachment-row > div { display: flex; min-width: 0; flex-direction: column; }
.attachment-row strong, .attachment-row span, .attachment-row small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attachment-row span { margin-top: 2px; color: var(--muri-text-secondary); font-size: 11px; }
.attachment-row small { margin-top: 4px; color: var(--muri-text-tertiary); font-size: 11px; }
.audit-section h3 { margin: 0 0 9px; font-size: 13px; }
.audit-section + .audit-section { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--muri-border); }
.audit-list article { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; padding: 10px; border-radius: var(--muri-radius-sm); background: var(--muri-surface-muted); }
.audit-list article > div { display: flex; flex-direction: column; }
.audit-list article > div:nth-child(2) { align-items: flex-end; }
.audit-list span, .audit-list small { color: var(--muri-text-tertiary); font-size: 11px; }
.audit-list p { grid-column: 1 / -1; margin: 3px 0 0; color: var(--muri-text-secondary); font-size: 12px; }
.provenance-list article { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 9px; padding: 9px 10px; border: 1px solid var(--muri-border); border-radius: var(--muri-radius-sm); }
.provenance-list article > div { display: flex; flex-direction: column; }
.provenance-list span, .provenance-list small { color: var(--muri-text-tertiary); font-size: 11px; }
@media (max-width: 900px) {
  .summary-row { grid-template-columns: repeat(3, 1fr); }
  .summary-row > div { align-items: flex-start; padding: 10px; flex-direction: column; }
  .summary-row span { font-size: 11px; }
  .summary-row strong { margin-top: 2px; font-size: 18px; }
  .toolbar { grid-template-columns: 1fr; }
  .toolbar > span { display: none; }
  :global(.n-drawer) { max-width: 100% !important; }
  .detail-summary { grid-template-columns: 1fr 1fr; }
  .card-grid { grid-template-columns: auto 1fr auto 1fr; }
  .form-grid, .quantity-grid { grid-template-columns: 1fr; gap: 0; }
  .record-card dl { grid-template-columns: auto 1fr; }
  .relation-row { grid-template-columns: auto 1fr; }
  .relation-row > b { grid-column: 2; }
  .attachment-actions { align-items: stretch; flex-direction: column; }
  .attachment-actions > .n-select { width: 100%; }
  .attachment-row { align-items: flex-start; }
  .provenance-list article { grid-template-columns: auto 1fr; }
  .provenance-list article > small { grid-column: 2; }
  .selection-bar { inset: auto 12px 73px; width: calc(100% - 24px); max-width: none; overflow-x: auto; }
}
@media (prefers-reduced-motion: reduce) {
  :deep(.n-tabs-pane-wrapper), .relation-row { transition: none; }
}
</style>
