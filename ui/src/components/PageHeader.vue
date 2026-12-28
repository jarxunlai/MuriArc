<script setup lang="ts">
import { Bot, ChevronRight } from '@lucide/vue'
import { NButton } from 'naive-ui'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useAiAssistant } from '@/composables/useAiAssistant'

const props = withDefaults(defineProps<{
  title: string
  description?: string
  section?: string
  showAskAi?: boolean
}>(), {
  showAskAi: true,
})
const route = useRoute()
const ai = useAiAssistant()
// Pages may name their section explicitly; otherwise follow the route so breadcrumbs stay consistent.
const breadcrumbSection = computed(() => props.section
  ?? (typeof route.meta.section === 'string' ? route.meta.section : undefined))
function toggleAssistant() {
  if (ai.drawerOpen.value) ai.drawerOpen.value = false
  else ai.open(props.title, route.fullPath)
}
</script>

<template>
  <header class="page-header">
    <div class="heading">
      <div v-if="breadcrumbSection" class="breadcrumb">
        <span>{{ breadcrumbSection }}</span><ChevronRight :size="13" /><strong>{{ title }}</strong>
      </div>
      <h1>{{ title }}</h1>
      <p v-if="description">{{ description }}</p>
    </div>
    <div class="actions">
      <n-button v-if="showAskAi" secondary class="ask-ai" :aria-expanded="ai.drawerOpen.value" aria-controls="ai-workbench"
        :aria-label="ai.drawerOpen.value ? '收起 AI 助手' : '问 AI'"
        @click="toggleAssistant">
        <template #icon><Bot :size="17" /></template>
        {{ ai.drawerOpen.value ? '收起 AI' : '问 AI' }}
      </n-button>
      <slot name="actions" />
    </div>
  </header>
</template>

<style scoped>
.page-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; margin-bottom: 18px; }
.heading { min-width: 0; }
.breadcrumb { display: flex; align-items: center; gap: 4px; margin-bottom: 5px; color: var(--muri-text-tertiary); font-size: 12px; }
.breadcrumb strong { color: var(--muri-text-secondary); font-weight: 500; }
h1 { margin: 0; font-size: 24px; font-weight: 600; line-height: 1.35; letter-spacing: -0.01em; }
p { margin: 5px 0 0; color: var(--muri-text-secondary); line-height: 1.5; }
.actions { display: flex; flex: 0 0 auto; align-items: center; gap: 10px; }
@media (max-width: 900px) {
  .page-header { align-items: flex-start; margin-bottom: 14px; }
  h1 { font-size: 21px; }
  .heading p { font-size: 13px; }
  .ask-ai :deep(.n-button__content) { font-size: 0; }
  .ask-ai { width: 38px; padding: 0; }
}
@media(max-width:680px) {
  .page-header { flex-wrap:wrap; gap:12px; }
  .heading { width:100%; }
  .page-header:has(.ask-ai:only-child) { flex-wrap:nowrap; }
  .page-header:has(.ask-ai:only-child) .heading { width:auto; flex:1; }
  .actions { max-width:100%; flex-wrap:wrap; gap:7px; }
  .breadcrumb { display:none; }
  .ask-ai { order:10; }
  .actions :deep(.n-button) { min-height:40px; }
}
</style>
