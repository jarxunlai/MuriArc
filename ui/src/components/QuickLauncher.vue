<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { ArrowUpRight, ClipboardPaste, CornerDownLeft, Plus, Rat, Search, X } from '@lucide/vue'
import { useRouter } from 'vue-router'
import { gateway } from '@/services/gateway'
import { currentAuthSession, currentProjectId } from '@/services/projectContext'
import type { Animal } from '@/domain/models'
import { usePersonalRefresh } from '@/services/personalSync'

interface Destination {
  to: string
  label: string
  icon: Component
}
const props = defineProps<{
  destinations: Destination[]
  manageRegistry: boolean
  importAllowed: boolean
}>()
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const query = ref('')
const selected = ref(0)
const router = useRouter()
const shortcut = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'

const lookingUp = computed(() => query.value.trimStart().startsWith('@'))
const searching = ref(false)
const lookupError = ref('')
const matches = ref<Animal[]>([])
const term = computed(() => lookingUp.value ? query.value.trimStart().slice(1).trim() : '')
const lookupRevision = ref(0)
usePersonalRefresh(() => { if (term.value && dialog.value?.open) lookupRevision.value++ })
watch([term, currentProjectId, () => currentAuthSession.value?.user.id, lookupRevision], ([text, projectId], _, onCleanup) => {
  matches.value = []
  lookupError.value = ''
  searching.value = false
  if (!text || !dialog.value?.open) return
  if (new TextEncoder().encode(text).length > 256) {
    lookupError.value = '请缩短编号或品系名称'
    return
  }
  const controller = new AbortController()
  searching.value = true
  const timer = window.setTimeout(async () => {
    try {
      const scope = projectId ? { projectId } : undefined
      // Server searches are always bounded and scoped. The demo and offline
      // adapters already keep a lab-local registry.
      const rows = gateway.searchAnimalSummaries
        ? await gateway.searchAnimalSummaries(text, scope, controller.signal)
        : (await gateway.listAnimals(scope)).filter(row =>
            [row.code, row.legacyCode, row.strain].some(value => value?.toLowerCase().includes(text.toLowerCase())))
      if (!controller.signal.aborted) matches.value = rows.slice(0, 8)
    } catch {
      if (!controller.signal.aborted) lookupError.value = '查询失败，请确认连接和访问权限'
    } finally {
      if (!controller.signal.aborted) searching.value = false
    }
  }, 180)
  onCleanup(() => {
    window.clearTimeout(timer)
    controller.abort()
  })
}, { flush: 'sync' })
watch([currentProjectId, () => currentAuthSession.value?.user.id], () => {
  query.value = ''
  if (dialog.value?.open) dialog.value.close()
}, { flush: 'sync' })

function switchLookup() {
  query.value = lookingUp.value ? '' : '@'
  input.value?.focus()
}

const results = computed(() => {
  if (lookingUp.value) return matches.value.map(row => {
    const params = new URLSearchParams({ animal: row.id })
    if (currentProjectId.value) params.set('project_id', currentProjectId.value)
    const duplicate = matches.value.some(other => row.id !== other.id && row.code === other.code)
    const info = [row.strain, row.projectNames.join('、') || '未关联项目', duplicate ? row.id : ''].filter(Boolean).join(' · ')
    return { to: '/animals?' + params, label: row.code, type: info, icon: Rat }
  })
  const actions: Destination[] = []
  if (props.manageRegistry) {
    actions.push({ to: '/animals?action=register', icon: Plus, label: '登记小鼠' })
    actions.push({ to: '/cages?action=create', icon: Plus, label: '新增笼位' })
    if (props.importAllowed) actions.push({ to: '/animal-data?action=paste', icon: ClipboardPaste, label: '粘贴动物登记表' })
  }
  if (props.importAllowed) actions.push({ to: '/data?action=paste', icon: ClipboardPaste, label: '粘贴实验测量表' })
  const text = query.value.trim().toLocaleLowerCase()
  return [...actions.map(item => ({ ...item, type: '录入' })),
    ...props.destinations.map(item => ({ ...item, type: '页面' }))]
    .filter(item => (item.label + item.to + item.type).toLocaleLowerCase().includes(text))
})

watch(query, () => { selected.value = 0 })
function open() {
  if (!dialog.value || dialog.value.open) return
  query.value = ''
  selected.value = 0
  dialog.value.showModal()
  void nextTick(() => {
    input.value?.focus()
    if (list.value) list.value.scrollTop = 0
  })
}
function shortcutHandler(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.defaultPrevented || event.altKey || event.shiftKey
    || event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return
  if (document.querySelector('dialog[open], [aria-modal="true"], .n-modal, .n-drawer')) return
  event.preventDefault()
  open()
}
function move(delta: number) {
  const count = results.value.length
  if (!count) return
  selected.value = (selected.value + delta + count) % count
  list.value?.children[selected.value]?.scrollIntoView?.({ block: 'nearest' })
}
function choose(index: number) {
  const item = results.value[index]
  if (!item) return
  dialog.value?.close()
  void router.push(item.to)
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') choose(selected.value)
  else if (event.key === 'ArrowDown') move(1)
  else if (event.key === 'ArrowUp') move(-1)
  else return
  event.preventDefault()
}
onMounted(() => window.addEventListener('keydown', shortcutHandler))
onBeforeUnmount(() => window.removeEventListener('keydown', shortcutHandler))
</script>

<template>
  <button class="launch" type="button" aria-label="查找页面与操作" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" @click="open">
    <Search :size="16" aria-hidden="true" /><span>查找页面与操作</span><kbd>{{ shortcut }}</kbd>
  </button>
  <dialog ref="dialog" aria-label="快速导航" @click.self="dialog?.close()" @close="query = ''">
    <section class="launcher-body">
      <header>
        <Search :size="20" aria-hidden="true" />
        <input ref="input" v-model="query" role="combobox" aria-label="搜索页面与操作"
          aria-controls="launcher-results" aria-expanded="true" aria-autocomplete="list"
          :aria-activedescendant="results.length ? 'dest-' + selected : undefined"
          placeholder="搜索页面、操作或 @动物编号" autocomplete="off" @keydown="keydown" />
        <button type="button" class="lookup" :aria-pressed="lookingUp" @click="switchLookup">
          <Rat :size="15" />查动物
        </button>
        <button type="button" class="close" aria-label="关闭快速导航" @click="dialog?.close()"><X :size="18" /></button>
      </header>
      <div ref="list" id="launcher-results" role="listbox" aria-label="可用操作">
        <button v-for="(item, index) in results" :id="'dest-' + index" :key="item.to" type="button"
          role="option" tabindex="-1" :aria-selected="index === selected"
          @pointermove="selected = index" @click="choose(index)">
          <component :is="item.icon" :size="17" aria-hidden="true" />
          <span>{{ item.label }}</span><small>{{ item.type }}</small>
          <CornerDownLeft v-if="index === selected" :size="15" /><ArrowUpRight v-else :size="15" />
        </button>
      </div>
      <p v-if="lookingUp" role="status">
        {{ lookupError || (searching ? '正在查询…' : !term ? '在 @ 后输入动物编号或品系' : results.length
          ? (results.length === 8 ? '最多显示 8 条，请输入更多字符缩小范围' : '当前范围匹配 ' + results.length + ' 条')
          : '当前范围未找到匹配的动物') }}
      </p>
      <p v-else-if="!results.length" role="status">没有匹配的页面或操作</p>
      <footer>↑ ↓ 选择　 Enter 打开　 Esc 关闭</footer>
    </section>
  </dialog>
</template>

<style scoped>
button { display:flex; align-items:center; gap:10px; cursor:pointer; background:transparent; color:inherit; border:0; }
.launch { gap:8px; width:clamp(205px,23vw,350px); height:34px; padding:0 9px 0 12px; font-size:13px; color:var(--muri-text-secondary); border:1px solid var(--muri-border); border-radius:9px; background:var(--muri-surface-muted); transition:background var(--muri-transition-panel),border-color var(--muri-transition-panel); }
.launch:hover { color:var(--muri-text); border-color:var(--muri-border-strong); background:var(--muri-surface); }
kbd { margin-left:auto; color:var(--muri-text-secondary); padding:2px 5px; background:var(--muri-surface); border:1px solid var(--muri-border); border-radius:4px; font:11px var(--muri-font-sans); }
dialog { color:var(--muri-text); background:var(--muri-surface); border:1px solid var(--muri-border); border-radius:16px; padding:0; width:min(552px,calc(100vw - 24px)); box-shadow:0 22px 80px #11274432; margin: min(14vh,100px) auto auto; }
dialog[open] { animation:appear .18s cubic-bezier(.2,.76,.32,1); }
dialog::backdrop { background:rgba(18,28,45,.28); backdrop-filter:blur(3px); }
@keyframes appear { from { transform:translateY(-8px); opacity:0; } to { opacity:1; transform:none; } }
header { display:flex; align-items:center; gap:10px; padding:10px 12px 10px 20px; border-bottom:1px solid var(--muri-border); }
input { flex:1; min-width:0; background:none; border:0; color:inherit; outline:none; font-size:16px; }
header:focus-within { border-bottom-color:var(--muri-primary-border); }
.close { width:40px; height:40px; justify-content:center; }
[role=listbox] { padding:8px; max-height:min(54dvh,460px); overflow-y:auto; overscroll-behavior:contain; }
[role=option] { width:100%; min-height:44px; padding:0 12px; border-radius:8px; text-align:left; }
[role=option][aria-selected=true] { background:var(--muri-primary-soft); color:var(--muri-primary-pressed); }
[role=option] span { min-width: 0; overflow-wrap:anywhere; }
[role=option] svg { flex-shrink:0; }
small { margin-left:auto; color:var(--muri-text-secondary); max-width:48%; overflow-wrap:anywhere; }
.lookup { min-height:36px; padding:0 10px; white-space:nowrap; flex-shrink:0; font-size:13px; gap:5px; border-radius:8px; background:var(--muri-surface-muted); }
.lookup[aria-pressed=true],.lookup:hover { color:var(--muri-primary-pressed); background:var(--muri-primary-soft); }
@media(max-width:480px) { header { padding:8px 6px 8px 12px; gap:4px; }.lookup { padding:0 7px; } }
footer,p { padding:13px 20px; color:var(--muri-text-secondary); font-size:12px; }
footer { border-top:1px solid var(--muri-border); }
@media(max-width:1120px) {
  .launch { width:40px; height:40px; padding:0; justify-content:center; background:transparent; border-color:transparent; }
  .launch svg { width:19px; height:19px; }
  .launch span,kbd { display:none; }
}
@media(pointer:coarse) { footer { display:none; } }
</style>
