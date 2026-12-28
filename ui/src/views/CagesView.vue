<script setup lang="ts">
import { usePersonalRefresh } from '@/services/personalSync'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NPagination,
  NSelect,
  NSkeleton,
  NSpin,
  useMessage,
} from 'naive-ui'
import { AlertCircle, Boxes, CircleDashed, LayoutGrid, List, Plus, Rat, RefreshCw, Search, UsersRound } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import type { Animal, Cage } from '@/domain/models'
import { gateway, type CageAvailability } from '@/services/gateway'
import { loadRegistry } from '@/services/registry'
import { currentProjectId, hasLabRegistryAccess } from '@/services/projectContext'
import PageHeader from '@/components/PageHeader.vue'

const message = useMessage()
const route = useRoute()
const router = useRouter()
const cages = ref<Cage[]>([])
const animals = ref<Animal[]>([])
const loading = ref(true)
const search = ref('')
const room = ref<string | null>(null)
const filter = ref<'all' | 'attention' | 'empty'>('all')
const compactMode = ref(false)
const page = ref(1)
const pageSize = 24
const unassignedLimit = ref(16)
let registryRequest = 0
const selectedAnimalIds = ref<string[]>([])
const showAdd = ref(false)
const showMove = ref(false)
const pendingMoveIds = ref<string[]>([])
const moveTarget = ref<string | null>(null)
const availability = ref<CageAvailability[]>([])
const loadingTargets = ref(false)
const targetsUnavailable = ref(false)
let targetRequest = 0
const busy = ref(false)
const highlightedCage = ref<string | null>(null)
let highlightTimer: number | undefined
const newCage = reactive({ code: '', room: 'SPF-A', rack: 'R1', capacity: 5 })
const canManageCages = computed(() => gateway.mode === 'local' || hasLabRegistryAccess())
const accessContext = computed(() => currentProjectId.value
  ? { projectId: currentProjectId.value }
  : undefined)

const animalById = computed(() => new Map(animals.value.map((animal) => [animal.id, animal])))
const roomOptions = computed(() => [...new Set(cages.value.map((cage) => cage.room))].map((value) => ({ label: value, value })))
const fullOccupancy = computed(() => canManageCages.value && !(gateway.mode === 'remote' && currentProjectId.value))
const cageById = computed(() => new Map(cages.value.map((cage) => [cage.id, cage])))
const selected = computed(() => new Set(selectedAnimalIds.value))
const incomingByCage = computed(() => {
  const counts = new Map<string, number>()
  for (const id of pendingMoveIds.value) {
    const cage = animalById.value.get(id)?.cageId
    if (cage) counts.set(cage, (counts.get(cage) ?? 0) + 1)
  }
  return counts
})
const moveDestinations = computed(() => fullOccupancy.value
  ? cages.value.map(c => ({ id: c.id, code: c.code, capacity: c.capacity, occupied: c.animalIds.length, section: c.room }))
  : availability.value)
const targetOptions = computed(() => moveDestinations.value.map((cage) => {
  const incoming = pendingMoveIds.value.length - (incomingByCage.value.get(cage.id) ?? 0)
  const shortage = incoming > cage.capacity - cage.occupied
  const reason = !incoming ? '已在此笼' : shortage ? '位置不足' : ''
  const occupancy = `${cage.occupied}/${cage.capacity}`
  return {
    label: `${cage.code} · ${occupancy}${reason ? ' · ' + reason : ''} · ${cage.section}`,
    value: cage.id, disabled: Boolean(reason),
  }
}))

async function loadDestinations() {
  if (!showMove.value || !canManageCages.value || fullOccupancy.value) return
  const request = ++targetRequest
  availability.value = []
  loadingTargets.value = true
  targetsUnavailable.value = false
  try {
    const rows = await gateway.cageAvailability()
    if (request === targetRequest) availability.value = rows
  } catch {
    if (request === targetRequest) targetsUnavailable.value = true
  } finally {
    if (request === targetRequest) loadingTargets.value = false
  }
}
const originLabels = computed(() => [...new Set(pendingMoveIds.value.map((id) => {
  const cageId = animalById.value.get(id)?.cageId
  return cageId ? cageById.value.get(cageId)?.code ?? '未知笼位' : '未分配'
}))].join('、'))
const filteredCages = computed(() => {
  const query = search.value.trim().toLowerCase()
  return cages.value.filter((cage) => {
    if (room.value && cage.room !== room.value) return false
    if (filter.value !== 'all' && cage.status !== filter.value) return false
    const matchesQuery = !query || cage.code.toLowerCase().includes(query) || cage.summary.toLowerCase().includes(query)
      || cage.rack.toLowerCase().includes(query)
      || cage.animalIds.some((id) => matchesAnimal(animalById.value.get(id), query))
    return matchesQuery
  })
})
const attentionCount = computed(() => cages.value.filter((cage) => cage.status === 'attention').length)
const emptyCount = computed(() => cages.value.filter(cage => !cage.animalIds.length).length)
const totalAnimals = computed(() => cages.value.reduce((sum, cage) => sum + cage.animalIds.length, 0))
const visibleCages = computed(() => filteredCages.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const unassignedAnimals = computed(() => {
  if (filter.value !== 'all' || room.value || page.value !== 1) return []
  const query = search.value.trim().toLowerCase()
  return animals.value.filter(animal => !animal.cageId && (!query || matchesAnimal(animal,query)))
})
function matchesAnimal(animal: Animal | undefined, query: string) {
  return Boolean(animal && [animal.code, animal.genotype, animal.strain].some(s => s?.toLowerCase().includes(query)))
}
watch([filter, search, room], () => { page.value = 1; unassignedLimit.value = 16 }, { flush: 'sync' })
watch(filteredCages, items => { page.value = Math.max(1, Math.min(page.value, Math.ceil(items.length / pageSize))) })
function clearFilters() {
  search.value = ''
  room.value = null
  filter.value = 'all'
}
function jumpToCage(id: string) {
  const index = filteredCages.value.findIndex(c => c.id === id)
  if (index < 0) return
  page.value = Math.floor(index / pageSize) + 1
  void nextTick(() => document.querySelector<HTMLElement>('.cage-card.highlighted')?.scrollIntoView?.({ block: 'nearest' }))
}

async function load(afterWrite?: string) {
  loading.value = true
  const request = ++registryRequest
  try {
    const snapshot = await loadRegistry(gateway, accessContext.value)
    if (request !== registryRequest) return
    cages.value = snapshot.cages
    animals.value = snapshot.animals
    if (highlightedCage.value) jumpToCage(highlightedCage.value)
  } catch (error) {
    if (request !== registryRequest) return
    if (afterWrite) message.warning(afterWrite + '，但笼位列表未刷新。请点击刷新，不必再次提交。')
    else message.error(error instanceof Error ? error.message : '无法读取笼位，请重试')
  } finally { if (request === registryRequest) loading.value = false }
}

function applyRouteFocus(focus: unknown) {
  if (highlightTimer !== undefined) window.clearTimeout(highlightTimer)
  highlightedCage.value = typeof focus === 'string' ? focus : null
  if (!highlightedCage.value) return
  clearFilters()
  jumpToCage(highlightedCage.value)
  highlightTimer = window.setTimeout(() => {
    highlightedCage.value = null
    highlightTimer = undefined
  }, 1800)
}

function sexSymbol(sex?: Animal['sex']) { return sex === 'male' ? '♂' : sex === 'female' ? '♀' : '？' }
function animalLabel(id: string) { return animalById.value.get(id)?.code ?? id }
function openAnimal(id: string) { void router.push({ path: '/animals', query: { animal: id } }) }

function onDragStart(event: DragEvent, animalId: string) {
  if (!canManageCages.value) return
  event.dataTransfer?.setData('text/muriarc-animal', animalId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function reviewMove(ids: string[], target: string | null = null) {
  if (!canManageCages.value || busy.value || !ids.length || ids.some((id) => !animalById.value.has(id))) return
  pendingMoveIds.value = [...ids]
  moveTarget.value = target
  showMove.value = true
  void loadDestinations()
}

function onDrop(event: DragEvent, cageId: string) {
  if (!canManageCages.value || busy.value) return
  const animalId = event.dataTransfer?.getData('text/muriarc-animal')
  if (!animalId || !animalById.value.has(animalId)) return
  if (animalById.value.get(animalId)?.cageId === cageId) return
  const target = cages.value.find((cage) => cage.id === cageId)
  if (!target) return
  if (target.animalIds.length >= target.capacity) {
    message.warning('目标笼位当前已满，请选择其他笼位')
    return
  }
  reviewMove([animalId], cageId)
}

const canConfirmMove = computed(() => Boolean(
  canManageCages.value && !busy.value && showMove.value && pendingMoveIds.value.length
  && targetOptions.value.some((option) => option.value === moveTarget.value && !option.disabled)
))

async function move() {
  const ids = pendingMoveIds.value
  const target = moveTarget.value
  if (!target || !canConfirmMove.value) return
  busy.value = true
  try {
    await gateway.moveAnimals(ids, target)
    const targetCode = moveDestinations.value.find((cage) => cage.id === target)?.code
    selectedAnimalIds.value = selectedAnimalIds.value.filter((id) => !ids.includes(id))
    showMove.value = false
    const outcome = `已移动至笼位 ${targetCode ?? ''}`
    message.success(outcome)
    await load(outcome)
    applyRouteFocus(target)
  } catch (error) { message.error(error instanceof Error ? error.message : '移动失败') }
  finally { busy.value = false }
}

async function createCage() {
  if (!newCage.code.trim()) { message.warning('请输入笼位编号'); return }
  busy.value = true
  try {
    const created = await gateway.createCage({ ...newCage, code: newCage.code.trim().toUpperCase() })
    showAdd.value = false
    newCage.code = ''
    message.success('笼位已创建')
    await load('笼位已创建')
    if (created && fullOccupancy.value) applyRouteFocus(created.id)
    else if (created) message.info('新空笼可在全实验室视图查看，也可直接选为登记或转笼目标。')
  } catch (error) { message.error(error instanceof Error ? error.message : '创建失败') }
  finally { busy.value = false }
}

usePersonalRefresh(() => load(), () => busy.value || loading.value || showMove.value,
  ['registry', 'projects', 'records', 'ai'])
onMounted(() => load())
watch(() => route.query.action, (action) => {
  if (action !== 'create' || !canManageCages.value) return
  showAdd.value = true
  const { action: _action, ...query } = route.query
  void router.replace({ path: route.path, query })
}, { immediate: true })
watch(showMove, (open) => {
  if (open) return
  targetRequest++
  loadingTargets.value = false
  targetsUnavailable.value = false
  availability.value = []
})
onUnmounted(() => {
  targetRequest++
  registryRequest++
  if (highlightTimer !== undefined) window.clearTimeout(highlightTimer)
})
watch(() => route.query.focus, applyRouteFocus, { immediate: true })
watch(currentProjectId, () => {
  showMove.value = false
  pendingMoveIds.value = []
  selectedAnimalIds.value = []
  if (gateway.mode === 'remote') void load()
})
</script>

<template>
  <div class="page cages-page">
    <PageHeader title="笼位视图" section="动物管理" :description="canManageCages ? '按房间与笼架查看动物，选中后可批量转笼。' : '查看当前项目动物所在笼位；转笼仍由动物管理员完成。'">
      <template #actions>
        <n-button v-if="canManageCages" type="primary" @click="showAdd = true"><template #icon><Plus :size="17" /></template>新增笼位</n-button>
        <n-button secondary :loading="loading" @click="load()"><template #icon><RefreshCw :size="16" /></template>刷新</n-button>
      </template>
    </PageHeader>

    <n-alert v-if="!canManageCages" type="info" :show-icon="false" class="project-scope-note">
      本页只统计本项目动物。<template v-if="canManageCages">打开转笼窗口后，可按管理员权限核对全实验室的笼位余量。</template>
    </n-alert>

    <div class="cage-summary surface" aria-label="笼位概况">
      <div class="metric"><span class="metric-icon"><Boxes :size="20" /></span><div>笼位总数<strong>{{ cages.length }}</strong></div></div>
      <div class="metric"><span class="metric-icon"><Rat :size="20" /></span><div>{{ fullOccupancy ? '已入笼动物' : '项目内已入笼' }}<strong>{{ totalAnimals }}</strong></div></div>
      <button v-if="fullOccupancy" type="button" class="metric vacant-filter" :aria-pressed="filter === 'empty'"
        @click="filter = filter === 'empty' ? 'all' : 'empty'">
        <span class="metric-icon"><CircleDashed :size="20" /></span><span>空笼<strong>{{ emptyCount }}</strong></span>
      </button>
      <button v-if="fullOccupancy" type="button" class="metric attention-filter" :aria-pressed="filter === 'attention'"
        @click="filter = filter === 'attention' ? 'all' : 'attention'">
        <span class="metric-icon"><AlertCircle :size="20" /></span><span>需关注<strong>{{ attentionCount }}</strong></span>
      </button>
    </div>

    <section class="toolbar">
      <n-input v-model:value="search" clearable placeholder="编号、笼位或基因型" aria-label="搜索笼位与动物">
        <template #prefix><Search :size="16" /></template>
      </n-input>
      <n-select v-model:value="room" clearable :options="roomOptions" placeholder="全部区域" aria-label="按区域筛选" />
      <span class="result-count" role="status">{{ filteredCages.length }} 个笼位{{ filter === 'attention' ? ' · 仅需关注' : filter === 'empty' ? ' · 仅空笼' : '' }}
        <button v-if="search || room || filter !== 'all'" type="button" @click="clearFilters">清除筛选</button>
      </span>
      <div class="view-switch" role="group" aria-label="笼位显示方式">
        <button type="button" aria-label="卡片视图" :aria-pressed="!compactMode" @click="compactMode = false"><LayoutGrid :size="16" /></button>
        <button type="button" aria-label="紧凑视图" :aria-pressed="compactMode" @click="compactMode = true"><List :size="17" /></button>
      </div>
    </section>

    <div v-if="loading && !cages.length" class="cage-grid list-skeleton" aria-busy="true" aria-label="正在加载笼位">
      <div v-for="index in 6" :key="index" class="cage-card surface">
        <n-skeleton text style="width: 30%" /><n-skeleton text style="width: 45%; margin-top: 6px" />
        <n-skeleton text style="margin-top: 18px" /><n-skeleton height="56px" :sharp="false" style="margin-top: 12px" />
      </div>
    </div>
    <n-spin v-else :show="loading">
      <div class="cage-grid" :class="{ compact: compactMode }">
        <article
          v-for="cage in visibleCages" :key="cage.id" class="cage-card surface"
          :class="[`status-${cage.status}`, { highlighted: highlightedCage === cage.id }]"
          @dragover.prevent @drop.prevent="onDrop($event, cage.id)"
        >
          <header>
            <div><span class="cage-code muri-id">{{ cage.code }}</span><small>{{ cage.room }} · {{ cage.rack }}</small></div>
            <span class="cage-status" :class="`is-${cage.status}`"><i aria-hidden="true" />{{ cage.status === 'attention' ? '需关注' : cage.status === 'empty' ? '空笼' : '正常' }}</span>
          </header>
          <div class="capacity-row"><span>{{ cage.summary }}</span><strong>{{ fullOccupancy ? `${cage.animalIds.length} / ${cage.capacity}` : `项目内 ${cage.animalIds.length} 只` }}</strong></div>
          <div v-if="fullOccupancy" class="capacity-meter" aria-hidden="true" :style="{ '--slots': Math.min(24, cage.capacity) }">
            <i :style="{ width: Math.min(100, cage.animalIds.length / Math.max(cage.capacity, 1) * 100) + '%' }" />
          </div>

          <div v-if="cage.animalIds.length" class="animal-list">
            <div
              v-for="animalId in cage.animalIds" :key="animalId" class="animal-chip" :class="{ readonly: !canManageCages, checked: selected.has(animalId) }"
              :draggable="canManageCages" @dragstart="onDragStart($event, animalId)"
            >
              <n-checkbox v-if="canManageCages" :aria-label="`选择 ${animalLabel(animalId)}`" :checked="selected.has(animalId)" @click.stop @update:checked="(checked: boolean) => selectedAnimalIds = checked ? [...selectedAnimalIds, animalId] : selectedAnimalIds.filter((id) => id !== animalId)" />
              <button type="button" class="animal-open" @click="openAnimal(animalId)">
                <span class="muri-id">{{ animalLabel(animalId) }}</span>
                <small>{{ sexSymbol(animalById.get(animalId)?.sex) }} · {{ animalById.get(animalId)?.genotype }}</small>
              </button>
            </div>
          </div>
          <div v-else class="empty-cage"><UsersRound :size="22" /><span>可接收动物</span></div>
          <footer v-if="cage.note"><span>{{ cage.note }}</span></footer>
        </article>

        <article v-if="unassignedAnimals.length" class="cage-card unassigned-card surface">
          <header><div><span class="cage-code">未分配笼位</span><small>{{ fullOccupancy ? '全实验室动物' : '当前项目动物' }}</small></div><span class="cage-status is-empty"><i aria-hidden="true" />{{ unassignedAnimals.length }} 只</span></header>
          <div class="animal-list">
            <div v-for="animal in unassignedAnimals.slice(0, unassignedLimit)" :key="animal.id" class="animal-chip" :class="{ readonly: !canManageCages, checked: selected.has(animal.id) }">
              <n-checkbox v-if="canManageCages" :aria-label="`选择 ${animal.code}`" :checked="selected.has(animal.id)" @click.stop @update:checked="(checked: boolean) => selectedAnimalIds = checked ? [...selectedAnimalIds, animal.id] : selectedAnimalIds.filter((id) => id !== animal.id)" />
              <button type="button" class="animal-open" @click="openAnimal(animal.id)">
                <span class="muri-id">{{ animal.code }}</span><small>{{ sexSymbol(animal.sex) }} · {{ animal.genotype }}</small>
              </button>
            </div>
          </div>
          <n-button v-if="unassignedLimit < unassignedAnimals.length" text @click="unassignedLimit += 16">显示更多未分笼动物</n-button>
        </article>
      </div>
      <div v-if="filteredCages.length > pageSize" class="cage-pages">
        <n-pagination v-model:page="page" :page-count="Math.ceil(filteredCages.length / pageSize)" :page-slot="5" />
      </div>
    </n-spin>

    <n-empty v-if="!loading && !filteredCages.length && !unassignedAnimals.length" :description="cages.length ? '没有找到匹配的笼位' : '当前范围还没有笼位'" class="empty-result"><n-button v-if="search || room || filter !== 'all'" @click="clearFilters">清除筛选</n-button><n-button v-else-if="canManageCages" secondary @click="showAdd = true">创建第一个笼位</n-button></n-empty>

    <transition name="selection">
      <div v-if="canManageCages && selectedAnimalIds.length" class="selection-bar">
        <span>已选择 <strong>{{ selectedAnimalIds.length }}</strong> 只小鼠</span>
        <n-button quaternary size="small" @click="selectedAnimalIds = []">取消</n-button>
        <n-button type="primary" size="small" @click="reviewMove(selectedAnimalIds)">移动到笼位</n-button>
      </div>
    </transition>

    <n-modal v-model:show="showAdd" preset="card" title="新增笼位" class="dialog-card cage-dialog" :bordered="false">
      <n-form label-placement="top">
        <n-form-item label="笼位编号" required><n-input v-model:value="newCage.code" placeholder="例如 A04" /></n-form-item>
        <div class="form-grid"><n-form-item label="区域"><n-input v-model:value="newCage.room" /></n-form-item><n-form-item label="笼架"><n-input v-model:value="newCage.rack" /></n-form-item></div>
        <n-form-item label="容量上限"><n-input-number v-model:value="newCage.capacity" :min="1" :max="20" /></n-form-item>
      </n-form>
      <template #footer><div class="dialog-actions"><n-button @click="showAdd = false">取消</n-button><n-button type="primary" :loading="busy" @click="createCage">创建笼位</n-button></div></template>
    </n-modal>

    <n-modal v-model:show="showMove" preset="card" title="移动小鼠" class="dialog-card cage-dialog" :bordered="false" :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy">
      <p class="move-copy">确认将 {{ pendingMoveIds.length }} 只小鼠移动到目标笼位：</p>
      <p class="move-copy">原笼位：{{ originLabels }}</p>
      <p class="move-animals">{{ pendingMoveIds.map(animalLabel).join('、') }}</p>
      <n-alert v-if="targetsUnavailable" type="warning" :show-icon="false">
        笼位余量读取失败。<n-button text @click="loadDestinations">重试</n-button>
      </n-alert>
      <n-select v-model:value="moveTarget" :disabled="busy || loadingTargets || targetsUnavailable" :loading="loadingTargets" filterable :options="targetOptions" aria-label="目标笼位" placeholder="选择目标笼位" />
      <template #footer><div class="dialog-actions"><n-button :disabled="busy" @click="showMove = false">取消</n-button><n-button type="primary" :disabled="!canConfirmMove" :loading="busy" @click="move()">确认移动</n-button></div></template>
    </n-modal>
  </div>
</template>

<style scoped>
.move-animals { max-height: 5em; overflow-y: auto; overflow-wrap: anywhere; margin: 0 0 12px; }
.project-scope-note { margin-bottom: 12px; }
.cage-summary { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); padding:8px; gap:6px; margin:0 0 18px; border-radius:14px; }
.metric { position:relative; display:flex; align-items:center; gap:14px; min-width:0; border:1px solid transparent; border-radius:10px; padding:10px clamp(9px,1.4vw,24px); background:none; color:var(--muri-text-secondary); text-align:left; font-size:13px; transition:background var(--muri-transition-panel),border-color var(--muri-transition-panel); }
.metric + .metric::before { position:absolute; content:''; height:40px; width:1px; background:var(--muri-border); left:-4px; }
.metric strong { display:block; margin-top:2px; font-weight:640; color:var(--muri-text); font-size:25px; font-variant-numeric:tabular-nums; line-height:1.18; }
.metric-icon { flex:none; display:grid; place-items:center; width:38px; height:38px; background:var(--muri-primary-soft); color:var(--muri-primary); border-radius:11px; }
.vacant-filter .metric-icon { background:var(--muri-success-soft); color:var(--muri-success); }
.attention-filter .metric-icon { background:var(--muri-warning-soft); color:var(--muri-warning-text); }
button.metric:hover { background:var(--muri-surface-muted); }
.attention-filter[aria-pressed=true] { background:var(--muri-warning-soft); border-color:var(--muri-warning-border); }
.vacant-filter[aria-pressed=true] { background:var(--muri-success-soft); border-color:var(--muri-success-border); }
.toolbar { display:grid; grid-template-columns:minmax(220px,380px) minmax(140px,180px) 1fr auto; align-items:center; gap:10px; margin-bottom:14px; }
.result-count { justify-self:end; padding-right:4px; color:var(--muri-text-secondary); font-size:13px; }
.result-count button { border:0; background:none; color:var(--muri-primary); padding:3px 6px; }
.view-switch { display:flex; padding:3px; background:var(--muri-surface); border:1px solid var(--muri-border); border-radius:9px; }
.view-switch button { display:grid; place-items:center; padding:0; width:34px; height:28px; background:none; border:0; border-radius:6px; color:var(--muri-text-secondary); transition:background var(--muri-transition-panel); }
.view-switch button[aria-pressed=true] { background:var(--muri-primary-soft); color:var(--muri-primary); }
.cage-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr)); gap:15px; }
.cage-card { position:relative; min-width:0; padding:17px; overflow:hidden; border-radius:13px; box-shadow:0 2px 4px rgba(40,62,90,.025); transition:border-color var(--muri-transition-panel), box-shadow var(--muri-transition-panel); }
.cage-card:hover { border-color:var(--muri-border-strong); box-shadow:0 5px 14px rgba(30,62,99,.06); }
.cage-card.status-attention { border-color:#e8d8be; }
.cage-status { flex:none; display:inline-flex; align-items:center; gap:6px; color:var(--muri-text-secondary); font-size:12px; padding:4px 8px; border-radius:7px; white-space:nowrap; background:var(--muri-surface-sunken); }
.cage-status i { display:block; width:6px; height:6px; border-radius:50%; background:currentColor; }
.cage-status.is-normal { color:var(--muri-success); background:var(--muri-success-soft); }
.cage-status.is-attention { color:var(--muri-warning-text); background:var(--muri-warning-soft); }
.cage-card.highlighted { border-color:var(--muri-primary); box-shadow:0 0 0 3px rgba(15,95,170,.14); }
.cage-card header { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.cage-card header > div { display:flex; align-items:baseline; gap:10px; min-width:0; overflow-wrap:anywhere; flex-wrap:wrap; }
.cage-code { font-size:18px; font-weight:650; }
.cage-card header small { font-size:12px; color:var(--muri-text-secondary); }
.capacity-row { display:flex; justify-content:space-between; gap:8px; margin:12px 0 7px; color:var(--muri-text-secondary); font-size:13px; overflow-wrap:anywhere; }
.capacity-row strong { flex:none; color:var(--muri-text); font-weight:550; font-variant-numeric:tabular-nums; }
.capacity-meter { height:5px; background:var(--muri-surface-sunken); border-radius:5px; overflow:hidden; mask:repeating-linear-gradient(to right,black 0 calc(100% / var(--slots) - 3px), transparent calc(100% / var(--slots) - 3px) calc(100% / var(--slots))); }
.capacity-meter i { display:block; height:100%; background:#4281b9; transform-origin:left; }
.status-attention .capacity-meter i { background:#be802b; }
@media(prefers-reduced-motion:no-preference) {
  .capacity-meter i { animation:meter-in .29s cubic-bezier(.2,.76,.32,1); }
  @keyframes meter-in { from { transform:scaleX(0); } }
}
.animal-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; margin-top:14px; }
.animal-chip { display:grid; grid-template-columns:18px minmax(0,1fr); align-items:center; column-gap:7px; min-width:0; padding:7px 9px; border:1px solid transparent; border-radius:8px; background:var(--muri-surface-muted); cursor:grab; transition:border-color var(--muri-transition-fast),background var(--muri-transition-fast); }
.animal-chip:hover,.animal-chip:focus-within { border-color:var(--muri-primary-border); background:var(--muri-primary-soft); }
.animal-chip.checked { background:var(--muri-primary-soft); border-color:var(--muri-primary); }
.animal-chip:active { cursor:grabbing; }
.animal-chip.readonly { grid-template-columns:minmax(0,1fr); }
.animal-open { display:grid; gap:2px; min-width:0; padding:0; color:inherit; border:0; background:none; text-align:left; cursor:pointer; }
.animal-open > span { overflow:hidden; font-size:13px; font-weight:600; text-overflow:ellipsis; }
.animal-chip small { overflow:hidden; color:var(--muri-text-secondary); font-size:12px; text-overflow:ellipsis; white-space:nowrap; }
.empty-cage { display:flex; min-height:106px; align-items:center; justify-content:center; flex-direction:column; gap:7px; margin-top:14px; border:1px dashed var(--muri-border-strong); border-radius:9px; color:var(--muri-text-secondary); font-size:13px; }
.cage-card footer { margin-top:12px; color:var(--muri-warning-text); font-size:12px; }
.cage-pages { display:flex; justify-content:center; margin-top:20px; }
.empty-result { padding:64px 0; }
.compact { grid-template-columns:1fr; gap:8px; }
.compact .cage-card { padding:12px 15px; }
.compact .animal-list { grid-template-columns:repeat(auto-fill,minmax(min(125px,100%),1fr)); margin-top:9px; }
.compact .empty-cage { min-height:44px; flex-direction:row; }
.compact .capacity-row { margin:6px 0; }
.selection-bar { position: fixed; z-index: 40; inset: auto 24px 22px calc(var(--muri-sidebar-width) + 24px); display: flex; width: fit-content; max-width: calc(100% - var(--muri-sidebar-width) - 48px); margin: auto; align-items: center; gap: 9px; padding: 9px 10px 9px 15px; border: 1px solid var(--muri-border-strong); border-radius: var(--muri-radius); background: white; box-shadow: var(--muri-shadow); }
.selection-enter-active,.selection-leave-active { transition: opacity var(--muri-transition-panel), transform var(--muri-transition-panel); }
.selection-enter-from,.selection-leave-to { opacity: 0; transform: translateY(8px); }
.dialog-card { width: min(480px, calc(100vw - 28px)); }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 9px; }
.move-copy { margin: 0 0 12px; color: var(--muri-text-secondary); }
@media (max-width: 900px) {
  .toolbar { grid-template-columns: minmax(0,1fr) minmax(120px,150px) 1fr auto; }
  .view-switch button { width:40px; height:36px; }
  .metric { padding:8px; gap:9px; }
  .cage-card { padding:14px; }
  .cage-grid { gap:12px; }
  .animal-open { min-height:40px; align-content:center; }
  .animal-chip { cursor: pointer; }
  .selection-bar { inset: auto 12px 73px; width: calc(100% - 24px); max-width: none; justify-content: flex-end; }
  .selection-bar > span { margin-right: auto; }
}
@media(max-width:740px) {
  .toolbar { grid-template-columns:minmax(0,1fr) 124px; gap:7px; }
  .result-count { justify-self:start; }
  .view-switch { justify-self:end; }
  .cage-summary { gap:2px; padding:5px; margin-bottom:12px; }
  .metric { flex-direction:column; align-items:flex-start; padding:8px 5px; font-size:12px; gap:4px; }
  .metric-icon { width:24px; height:24px; border-radius:6px; }
  .metric-icon svg { width:15px; height:15px; }
  .metric strong { font-size:20px; }
  .metric + .metric::before { display:none; }
  .selection-bar { flex-wrap:wrap; bottom:calc(72px + env(safe-area-inset-bottom)); }
  .cage-card header > div { gap:6px; }
}
@media(max-width:370px) {
  .toolbar { grid-template-columns:minmax(0,1fr) 108px; }
  .animal-list { grid-template-columns:1fr; }
  .metric { font-size:11px; padding:6px 4px; }
}
</style>
