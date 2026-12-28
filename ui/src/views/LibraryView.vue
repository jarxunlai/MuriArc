<script setup lang="ts">
import { usePersonalRefresh } from '@/services/personalSync'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { NButton, NEmpty, NPopconfirm, NSelect, NTag, useMessage } from 'naive-ui'
import { Camera, Download, Eye, FolderUp, RefreshCw, Trash2 } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import { gateway, type LibraryRecord } from '@/services/gateway'
import { currentProjectId } from '@/services/projectContext'

const message = useMessage()
const projects = ref<Array<{ id: string; name: string }>>([])
const selected = ref<string>()
const items = ref<LibraryRecord[]>([])
const loading = ref(false)
const loadingProjects = ref(true)
const loadError = ref('')
const deletingId = ref<string>()
const uploading = ref(false)
let readGeneration = 0
let disposed = false
const uploads = ref<Array<{ name: string; status: string }>>([])

const options = computed(() => projects.value.map((project) => ({
  label: project.name,
  value: project.id,
})))

const emptyDescription = computed(() => {
  if (loadError.value) return loadError.value
  if (!projects.value.length) return '没有可访问的项目'
  if (!selected.value) return '请选择项目以查看或上传资料'
  if (!gateway.listLibrary) return '当前运行模式不提供项目资料列表'
  return '项目收件箱为空'
})

async function load() {
  if (disposed) return
  loadError.value = ''
  const generation = ++readGeneration
  const projectId = selected.value
  if (!gateway.listLibrary || !projectId) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const rows = await gateway.listLibrary(projectId)
    if (generation === readGeneration) items.value = rows
  } catch (error) {
    if (generation === readGeneration) {
      loadError.value = error instanceof Error ? error.message : '无法读取资料库'
      message.error(loadError.value)
    }
  } finally {
    if (generation === readGeneration) loading.value = false
  }
}

async function changeProject(value: string | null) {
  if (uploading.value) return
  selected.value = value ?? undefined
  items.value = []
  uploads.value = []
  await load()
}

async function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  const projectId = selected.value
  if (!files.length || !projectId || !gateway.uploadAttachment || uploading.value) return
  if (files.reduce((total, file) => total + file.size, 0) > 500 * 1024 * 1024) {
    message.error('单批文件总量不能超过 500 MiB')
    return
  }
  uploading.value = true
  uploads.value = files.map((file) => ({ name: file.name, status: '等待' }))
  try {
    for (let index = 0; index < files.length; index += 1) {
      if (disposed) break
      const file = files[index]
      uploads.value[index].status = '上传中'
      try {
        await gateway.uploadAttachment({
          entityType: 'project',
          entityId: projectId,
          projectId,
          fileName: file.name,
          mediaType: file.type || undefined,
          content: file,
        })
        uploads.value[index].status = '完成'
      } catch (error) {
        uploads.value[index].status = '失败'
        if (!disposed) message.error(`${file.name}：${error instanceof Error ? error.message : '上传失败'}`)
      }
    }
    if (!disposed) await load()
  } finally {
    uploading.value = false
  }
}

async function deleteEntry(entry: LibraryRecord) {
  if (!gateway.deleteAttachment) {
    message.warning('当前运行模式未提供附件删除')
    return
  }
  deletingId.value = entry.attachment.id
  try {
    await gateway.deleteAttachment({
      id: entry.attachment.id,
      expectedRevision: entry.attachment.revision,
      reason: 'project library deletion',
    })
    message.success('资料已删除')
    await load()
  } catch (error) {
    message.error(error instanceof Error ? error.message : '删除资料失败')
  } finally {
    deletingId.value = undefined
  }
}

function size(value: number) {
  return value > 1048576
    ? `${(value / 1048576).toFixed(1)} MiB`
    : `${(value / 1024).toFixed(1)} KiB`
}

function open(href?: string) {
  if (href) window.open(href, '_blank', 'noopener,noreferrer')
}

async function loadProjects() {
  loadingProjects.value = true
  loadError.value = ''
  try {
    const result = await gateway.listProjects()
    if (disposed) return
    projects.value = result
    const preferred = selected.value ?? currentProjectId.value
    selected.value = preferred
      ? result.find((project) => project.id === preferred)?.id
      : result.length === 1 ? result[0].id : undefined
    await load()
  } catch (error) {
    if (!disposed) {
      loadError.value = error instanceof Error ? error.message : '无法读取项目列表'
      message.error(loadError.value)
    }
  } finally {
    if (!disposed) loadingProjects.value = false
  }
}

function refresh() {
  if (loadingProjects.value || loading.value || uploading.value) return
  return selected.value ? load() : loadProjects()
}

usePersonalRefresh(loadProjects, () => loading.value || loadingProjects.value || uploading.value || !!deletingId.value)
onMounted(loadProjects)
onUnmounted(() => {
  disposed = true
  readGeneration++
})
</script>

<template>
  <div class="page">
    <PageHeader title="项目资料库" description="查看项目文件，或上传实验资料。关联到实验的文件不必重复上传。">
      <template #actions>
        <n-button aria-label="刷新项目资料库" :loading="loadingProjects || loading" :disabled="uploading" @click="refresh">
          <template #icon><RefreshCw :size="16" /></template>
          刷新
        </n-button>
      </template>
    </PageHeader>

    <section class="toolbar surface">
      <strong v-if="projects.length === 1 && selected" class="library-scope">{{ projects[0].name }}</strong>
      <n-select v-else-if="projects.length"
        aria-label="资料库项目"
        :value="selected"
        :disabled="uploading"
        :options="options"
        filterable
        placeholder="选择项目"
        @update:value="changeProject"
      />
      <label class="upload" :class="{ disabled: !selected || uploading || !gateway.uploadAttachment }">
        <FolderUp :size="17" />
        选择文件
        <input
          type="file"
          :disabled="!selected || uploading || !gateway.uploadAttachment"
          multiple
          accept="image/*,.pdf,.tif,.tiff,.heic,.heif,.csv,.xlsx,.h5ad,.fastq,.fq,.bam"
          @change="choose"
        >
      </label>
      <label class="upload mobile-only" :class="{ disabled: !selected || uploading || !gateway.uploadAttachment }">
        <Camera :size="17" />
        相机/相册
        <input type="file" :disabled="!selected || uploading || !gateway.uploadAttachment" multiple accept="image/*" capture="environment" @change="choose">
      </label>
      <span>{{ uploading ? '正在上传到所选项目；离开页面会停止尚未开始的文件' : '单批最多 500 MiB' }}</span>
    </section>

    <section v-if="uploads.length" class="upload-status surface">
      <div v-for="(upload, index) in uploads" :key="index">
        <span>{{ upload.name }}</span>
        <n-tag
          size="small"
          :type="upload.status === '失败' ? 'error' : upload.status === '完成' ? 'success' : 'info'"
        >
          {{ upload.status }}
        </n-tag>
      </div>
    </section>

    <section class="grid">
      <article v-for="entry in items" :key="entry.attachment.id" class="surface">
        <div class="thumb" @click="open(entry.attachment.previewHref)">
          <img
            v-if="entry.attachment.previewSupported && entry.attachment.mediaType?.startsWith('image/')"
            :src="entry.attachment.previewHref"
            :alt="entry.attachment.fileName"
          >
          <Eye v-else-if="entry.attachment.previewSupported" :size="28" />
          <span v-else>不可在线预览</span>
        </div>
        <div class="meta">
          <strong>{{ entry.attachment.fileName }}</strong>
          <span>{{ size(entry.attachment.sizeBytes) }} · v{{ entry.attachment.version }}</span>
          <small>{{ entry.attachment.previewReason ?? ('已关联 ' + entry.links.length + ' 个对象') }}</small>
        </div>
        <div class="actions">
          <n-button v-if="entry.attachment.previewSupported" size="small" @click="open(entry.attachment.previewHref)">
            <template #icon><Eye :size="14" /></template>
            预览
          </n-button>
          <n-button size="small" @click="open(entry.attachment.contentHref)">
            <template #icon><Download :size="14" /></template>
            下载
          </n-button>
          <n-popconfirm
            positive-text="删除"
            negative-text="取消"
            :disabled="entry.links.length > 0 || !gateway.deleteAttachment"
            @positive-click="deleteEntry(entry)"
          >
            <template #trigger>
              <n-button
                size="small"
                type="error"
                secondary
                :loading="deletingId === entry.attachment.id"
                :disabled="entry.links.length > 0 || !gateway.deleteAttachment"
              >
                <template #icon><Trash2 :size="14" /></template>
                删除
              </n-button>
            </template>
            删除后资料将从项目资料库隐藏，并保留审计记录。
          </n-popconfirm>
        </div>
      </article>
      <p v-if="loadingProjects || loading" role="status">正在读取{{ loadingProjects ? '项目' : '资料' }}…</p>
      <n-empty v-else-if="!items.length" :description="emptyDescription" />
    </section>
  </div>
</template>

<style scoped>
.toolbar { display: grid; grid-template-columns: minmax(220px, 320px) auto auto 1fr; gap: 10px; align-items: center; padding: 12px; margin-bottom: 10px; }
.toolbar > span { color: var(--muri-text-tertiary); font-size: 11px; }
.upload { display: flex; min-height: 36px; align-items: center; gap: 7px; padding: 0 13px; border-radius: var(--muri-radius-sm); color: var(--muri-surface); background: var(--muri-primary); cursor: pointer; }
.upload.disabled { opacity: .55; cursor: not-allowed; }
.upload { position: relative; }
.upload:focus-within { outline: 2px solid var(--muri-primary); outline-offset: 2px; }
.upload input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: inherit; }
.upload-status { padding: 10px; margin-bottom: 10px; }
.upload-status div { display: flex; justify-content: space-between; padding: 4px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
.grid article { overflow: hidden; }
.thumb { display: grid; height: 150px; place-items: center; background: var(--muri-surface-sunken); color: var(--muri-text-tertiary); cursor: pointer; }
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.meta { display: flex; padding: 12px; flex-direction: column; }
.meta span,.meta small { color: var(--muri-text-tertiary); font-size: 11px; }
.actions { display: flex; flex-wrap: wrap; gap: 7px; padding: 0 12px 12px; }
@media (max-width: 700px) { .toolbar { grid-template-columns: 1fr; }.grid { grid-template-columns: 1fr; }.thumb { height: 190px; } }
</style>
