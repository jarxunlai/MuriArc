<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import type { AiWriteDraft } from '@/domain/models'
import { draftDescriptions, managementFieldLabel, managementValue } from '@/domain/aiDrafts'

const props = defineProps<{ draft: AiWriteDraft }>()
defineEmits<{ open: [] }>()
const expanded = ref(false)
watch(() => props.draft.status, () => { expanded.value = false })
const settled = computed(() => props.draft.status !== 'pending_approval')
const destination = computed(() => {
  const { status, tool, appliedEntityId, projectId, changes } = props.draft
  if (!appliedEntityId || !projectId || status !== 'applied') return
  const query = { project_id: projectId }
  if (tool === 'experiment_draft' || tool === 'experiment_grouping_draft') {
    const section = tool === 'experiment_draft' ? 'overview' : 'animals'
    return { name: 'experiment-detail', params: { experimentId: appliedEntityId, section }, query }
  }
  if (tool === 'breeding_pair_draft') {
    return { name: 'breeding', query: { ...query, tab: 'pairs', pair: appliedEntityId } }
  }
  if (tool === 'animal_registration_draft') {
    return { name: 'animals', query: { ...query, animal: appliedEntityId } }
  }
  if (tool === 'animal_note_draft') {
    const target = changes.find(change => change.path === '/animal')?.after
    if (target && typeof target === 'object' && 'id' in target && typeof target.id === 'string') {
      return { name: 'animals', query: { ...query, animal: target.id } }
    }
  }
})
const recordLabel = computed(() => {
  switch (props.draft.tool) {
    case 'experiment_draft': return '打开实验'
    case 'experiment_grouping_draft': return '查看实验分组'
    case 'breeding_pair_draft': return '查看繁育配对'
    default: return '查看动物档案'
  }
})
</script>

<template>
  <section class="management-preview" aria-label="待核对的业务内容">
    <button v-if="settled" type="button" class="disclosure" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? '收起核对内容' : '查看核对内容' }}
    </button>
    <p v-if="!settled">{{ draftDescriptions[draft.tool ?? ''] }}</p>
    <p v-if="!settled && draft.tool === 'experiment_draft' && !draft.changes.some(change => change.path === '/template')">
      此草案未绑定测量模板。若需批量导入测量，请先让助手按已发布的模板重新准备草案。
    </p>
    <dl v-if="!settled || expanded">
      <div v-for="change in draft.changes" :key="change.path">
        <dt>{{ managementFieldLabel(change.path) }}</dt>
        <dd>{{ managementValue(change.path, change.after) }}</dd>
      </div>
      <div v-if="draft.appliedEntityId && draft.status === 'applied'">
        <dt>记录 ID</dt><dd class="muri-id">{{ draft.appliedEntityId }}</dd>
      </div>
    </dl>
    <router-link v-if="destination" class="record-link" :to="destination" @click="$emit('open')">
      {{ recordLabel }}<ArrowUpRight :size="15" />
    </router-link>
  </section>
</template>

<style scoped>
.management-preview { margin:8px 0; }
.disclosure { background:transparent; border:0; padding:0; min-height:36px; color:var(--muri-text-secondary); margin-right:20px; font-size:13px; }
.disclosure:hover { color:var(--muri-primary); }
.record-link { display:inline-flex; align-items:center; gap:6px; margin-top:8px; min-height:36px; color:var(--muri-primary); font-weight:600; }
.record-link:hover { text-decoration:underline; }
p { color:var(--muri-text-secondary); line-height:1.6; font-size:13px; }
dl { margin:0; border:1px solid var(--muri-border); border-radius:var(--muri-radius); overflow:hidden; }
dl > div { display:grid; grid-template-columns:minmax(74px, 23%) minmax(0,1fr); }
dl > div + div { border-top:1px solid var(--muri-border); }
dd,dt { padding:8px 10px; margin:0; font-size:13px; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.6; }
dt { color:var(--muri-text-secondary); background:var(--muri-surface-muted); }
dd { background:var(--muri-surface); }
</style>
