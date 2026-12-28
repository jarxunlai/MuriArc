<script setup lang="ts">
import { onMounted } from 'vue'
import { NButton, useMessage } from 'naive-ui'
import { MessageSquarePlus } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import AiWorkspaceShell from '@/components/AiWorkspaceShell.vue'
import { useAiAssistant } from '@/composables/useAiAssistant'

const ai = useAiAssistant()
const toast = useMessage()

onMounted(async () => {
  ai.setContext('AI 工作台', '/ai')
  try {
    await ai.loadModels(true)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '无法读取 AI 模型配置')
  }
})
</script>

<template>
  <div class="page ai-page">
    <PageHeader
      title="AI 工作台"
      description="查询项目记录，起草动物登记、实验设计、繁育配对和测量变更。"
      :show-ask-ai="false"
    >
      <template #actions>
        <n-button v-if="ai.conversationId.value" type="primary" secondary :disabled="ai.busy.value" @click="ai.newConversation">
          <template #icon><MessageSquarePlus :size="17" /></template>
          新会话
        </n-button>
      </template>
    </PageHeader>
    <AiWorkspaceShell class="workspace-surface surface" />
  </div>
</template>

<style scoped>
.ai-page {
  display:flex; flex-direction:column; min-height:540px;
  height:calc(100dvh - var(--muri-topbar-height)); padding-bottom:16px;
}
.workspace-surface { flex:1 1 0; min-height:0; }
@media (max-width:900px) {
  .ai-page {
    height:calc(100dvh - 56px); min-height:460px;
    padding:12px 12px calc(72px + env(safe-area-inset-bottom));
  }
  .ai-page :deep(.page-header) { margin-bottom:10px; align-items:center; flex-wrap:nowrap; }
  .ai-page :deep(.page-header .heading) { width:auto; }
  .ai-page :deep(.page-header .heading p), .ai-page :deep(.breadcrumb) { display:none; }
}
</style>
