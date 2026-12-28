<script setup lang="ts">
import { usePersonalRefresh } from '@/services/personalSync'
import { computed, onMounted, ref, watch } from 'vue'
import { RefreshCw, Search, ShieldCheck, Trash2 } from '@lucide/vue'
import {
  NAlert,
  NButton,
  NEmpty,
  NInput,
  NInputNumber,
  NPopconfirm,
  NSelect,
  NSpin,
  NTag,
  useMessage,
} from 'naive-ui'
import PageHeader from '@/components/PageHeader.vue'
import {
  currentAuthSession,
  gateway,
  type OperationRecord,
  type TechnicalLogCleanupPreview,
  type TechnicalLogPolicy,
} from '@/services/gateway'
import { currentProjectId } from '@/services/projectContext'

const message = useMessage()
const loading = ref(false)
const items = ref<OperationRecord[]>([])
// '' is the "all" option; Naive Select treats a null value as no selection and hides its label.
const scope = ref('')
const source = ref('')
const search = ref('')
const rootLogAdmin = computed(() => currentAuthSession.value?.user.isEnvironmentRoot === true
  && Boolean(gateway.getTechnicalLogPolicy))
const logPolicy = ref<TechnicalLogPolicy>()
const maxRows = ref<number | null>(null)
const minRetentionDays = ref<number | null>(null)
const cleanupPreview = ref<TechnicalLogCleanupPreview>()
const logBusy = ref(false)
const policyDirty = computed(() => Boolean(logPolicy.value) && (
  maxRows.value !== logPolicy.value?.maxRows || minRetentionDays.value !== logPolicy.value?.minRetentionDays
))
watch([maxRows, minRetentionDays], () => { cleanupPreview.value = undefined })

const scopes = [
  { label: '全部活动', value: '' },
  { label: '动物', value: 'animal' },
  { label: '实验', value: 'experiment' },
  { label: '项目', value: 'project' },
  { label: 'AI', value: 'ai' },
]
const sources = [
  { label: '全部来源', value: '' },
  { label: 'Web', value: 'web' },
  { label: '桌面端', value: 'desktop' },
  { label: 'API', value: 'api' },
  { label: 'AI', value: 'ai' },
  { label: 'MCP', value: 'mcp' },
  { label: '迁移', value: 'migration' },
]
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase()
  return term
    ? items.value.filter((item) => `${item.title} ${item.summary} ${item.actor.display_name}`.toLowerCase().includes(term))
    : items.value
})

async function load() {
  if (!gateway.listOperations) return
  loading.value = true
  try {
    const query = new URLSearchParams()
    if (scope.value) query.set('scope', scope.value)
    if (source.value) query.set('source', source.value)
    items.value = await gateway.listOperations(query)
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法读取活动记录')
  } finally {
    loading.value = false
  }
}

async function loadLogPolicy() {
  if (!rootLogAdmin.value || !gateway.getTechnicalLogPolicy) return
  logBusy.value = true
  try {
    logPolicy.value = await gateway.getTechnicalLogPolicy()
    maxRows.value = logPolicy.value.maxRows
    minRetentionDays.value = logPolicy.value.minRetentionDays
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法读取技术日志策略')
  } finally {
    logBusy.value = false
  }
}

async function saveLogPolicy() {
  if (logBusy.value || !policyDirty.value || !gateway.saveTechnicalLogPolicy || !logPolicy.value
    || maxRows.value == null || minRetentionDays.value == null) return
  logBusy.value = true
  try {
    logPolicy.value = await gateway.saveTechnicalLogPolicy({
      maxRows: maxRows.value,
      minRetentionDays: minRetentionDays.value,
      expectedRevision: logPolicy.value.revision,
    })
    cleanupPreview.value = undefined
    message.success('技术日志自动清理策略已保存')
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法保存技术日志策略')
  } finally {
    logBusy.value = false
  }
}

async function previewLogCleanup() {
  if (logBusy.value || !logPolicy.value || policyDirty.value || !gateway.previewTechnicalLogCleanup) return
  cleanupPreview.value = undefined
  logBusy.value = true
  try {
    const next = await gateway.previewTechnicalLogCleanup()
    if (next.policyRevision !== logPolicy.value.revision) {
      logPolicy.value = undefined
      message.error('保留策略已变更，请重新读取策略后再预览。')
      return
    }
    cleanupPreview.value = next
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法预览技术日志清理')
  } finally {
    logBusy.value = false
  }
}

async function cleanTechnicalLogs() {
  if (logBusy.value || policyDirty.value || !gateway.cleanupTechnicalLogs || !cleanupPreview.value?.eligibleRows) return
  logBusy.value = true
  try {
    cleanupPreview.value = await gateway.cleanupTechnicalLogs({
      expectedPolicyRevision: cleanupPreview.value.policyRevision,
      expectedEligibleRows: cleanupPreview.value.eligibleRows,
    })
    message.success('符合保留策略的技术日志已删除，正式 Audit 与 Provenance 未受影响')
  } catch (error) {
    cleanupPreview.value = undefined
    message.error(error instanceof Error ? error.message : '技术日志清理失败，请重新预览')
  } finally {
    logBusy.value = false
  }
}

function date(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(new Date(value))
}

watch([scope, source], load)
watch(currentProjectId, () => {
  if (gateway.mode === 'remote') void load()
})
usePersonalRefresh(load, () => loading.value)
onMounted(() => {
  void load()
  void loadLogPolicy()
})
</script>

<template>
  <div class="page activity-page">
    <PageHeader title="活动记录" section="管理与工具" description="只展示会影响动物、项目、实验或数据的关键活动；同一批次合并为一条摘要。">
      <template #actions><n-button secondary :loading="loading" @click="load"><template #icon><RefreshCw :size="16" /></template>刷新</n-button></template>
    </PageHeader>

    <n-alert type="info" :show-icon="false" class="audit-note">
      活动记录用于日常查看。正式审计与来源记录会保留各条记录的版本与变更内容，不参与自动清理。
    </n-alert>

    <section v-if="rootLogAdmin" class="log-policy surface">
      <div class="log-policy-copy">
        <ShieldCheck :size="18" />
        <div><strong>技术日志保留</strong><span>仅环境管理员可更改策略或清理。只有同时超出保留条数和最短天数的技术日志才可删除，正式审计不受影响。</span></div>
      </div>
      <template v-if="logPolicy">
        <label>保留条数<n-input-number v-model:value="maxRows" :disabled="logBusy" :min="1000" :max="1000000" :step="1000" aria-label="技术日志保留条数" /></label>
        <label>最短保留天数<n-input-number v-model:value="minRetentionDays" :disabled="logBusy" :min="1" :max="3650" aria-label="技术日志最短保留天数" /></label>
        <n-button secondary :disabled="logBusy || !policyDirty || maxRows == null || minRetentionDays == null" @click="saveLogPolicy">保存策略</n-button>
        <n-button secondary :disabled="logBusy || policyDirty" @click="previewLogCleanup">预览清理</n-button>
        <span v-if="policyDirty" class="policy-hint">策略尚未保存，保存后请重新预览。</span>
      </template>
      <n-button v-else secondary :loading="logBusy" @click="loadLogPolicy">重新读取策略</n-button>
      <div v-if="cleanupPreview" class="cleanup-preview">
        <span>现有 {{ cleanupPreview.totalRows }} 条；按当前策略可删除 {{ cleanupPreview.eligibleRows }} 条。</span>
        <n-popconfirm
          positive-text="确认删除"
          negative-text="取消"
          :disabled="logBusy || policyDirty || cleanupPreview.eligibleRows === 0"
          @positive-click="cleanTechnicalLogs"
        >
          <template #trigger><n-button type="error" secondary :disabled="logBusy || policyDirty || cleanupPreview.eligibleRows === 0"><template #icon><Trash2 :size="15" /></template>删除可清理日志</n-button></template>
          将按已保存的策略清理技术日志，本次清理会记入正式审计。
        </n-popconfirm>
      </div>
    </section>

    <section class="filters surface">
      <n-input v-model:value="search" clearable placeholder="搜索活动或操作者"><template #prefix><Search :size="16" /></template></n-input>
      <n-select v-model:value="scope" :options="scopes" />
      <n-select v-model:value="source" :options="sources" />
      <span>{{ filtered.length }} 条关键活动</span>
    </section>

    <n-spin :show="loading">
      <section v-if="filtered.length" class="activity-list surface">
        <article v-for="item in filtered" :key="item.id" class="activity-row">
          <time :datetime="item.occurredAt">{{ date(item.occurredAt) }}</time>
          <span class="activity-dot" />
          <div class="activity-content">
            <header>
              <strong>{{ item.title }}</strong>
              <n-tag v-if="item.batchCount > 1" size="small" type="info" :bordered="false">批量 {{ item.batchCount }} 项</n-tag>
              <n-tag size="small" :bordered="false">{{ item.source }}</n-tag>
            </header>
            <p>{{ item.summary }}</p>
            <small>{{ item.actor.display_name }}<template v-if="item.reason"> · {{ item.reason }}</template></small>
          </div>
        </article>
      </section>
      <n-empty v-else-if="!loading" description="没有匹配的关键活动" class="empty-result" />
    </n-spin>
  </div>
</template>

<style scoped>
.policy-hint { grid-column: 1 / -1; color: var(--muri-text-secondary); }
.audit-note { margin-bottom: 12px; }
.log-policy { display: grid; grid-template-columns: minmax(280px, 1fr) 150px 150px auto auto; align-items: center; gap: 10px; margin-bottom: 12px; padding: 12px; }.log-policy-copy { display: flex; align-items: flex-start; gap: 8px; }.log-policy-copy svg { flex: 0 0 auto; color: var(--muri-primary); }.log-policy-copy div { display: flex; flex-direction: column; }.log-policy-copy span,.cleanup-preview span { color: var(--muri-text-tertiary); font-size: 11px; }.cleanup-preview { display: flex; grid-column: 1 / -1; align-items: center; justify-content: flex-end; gap: 12px; padding-top: 8px; border-top: 1px solid var(--muri-border); }
.filters { display: grid; grid-template-columns: minmax(260px, 1fr) 150px 150px auto; align-items: center; gap: 10px; padding: 11px; margin-bottom: 12px; }
.filters > span { color: var(--muri-text-tertiary); font-size: 12px; }
.activity-list { padding: 4px 16px; }
.activity-row { display: grid; grid-template-columns: 116px 14px minmax(0, 1fr); gap: 12px; padding: 16px 0; border-bottom: 1px solid var(--muri-border); }
.activity-row:last-child { border-bottom: 0; }
.activity-row time { padding-top: 2px; color: var(--muri-text-tertiary); font-size: 12px; }
.activity-dot { width: 9px; height: 9px; margin-top: 5px; border: 2px solid var(--muri-surface); border-radius: 50%; background: var(--muri-text-tertiary); box-shadow: 0 0 0 2px var(--muri-primary-soft); }
.activity-content header { display: flex; align-items: center; gap: 7px; }
.activity-content header strong { margin-right: auto; font-size: 14px; }
.activity-content p { margin: 5px 0 3px; color: var(--muri-text-secondary); }
.activity-content small { color: var(--muri-text-tertiary); }
.empty-result { padding: 80px 0; }
@media (max-width: 900px) {
  .log-policy { grid-template-columns: 1fr 1fr; }.log-policy-copy,.cleanup-preview { grid-column: 1 / -1; }.cleanup-preview { align-items: stretch; flex-direction: column; }
  .filters { grid-template-columns: 1fr 1fr; }
  .filters > :first-child { grid-column: 1 / -1; }
  .filters > span { display: none; }
  .activity-list { padding: 2px 13px; }
  .activity-row { grid-template-columns: 12px minmax(0, 1fr); gap: 10px; }
  .activity-row time { grid-column: 2; grid-row: 2; padding: 0; }
  .activity-dot { grid-column: 1; grid-row: 1 / span 2; }
  .activity-content { grid-column: 2; grid-row: 1; }
}
</style>
