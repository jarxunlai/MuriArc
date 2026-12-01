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
      description="查询动物与实验记录，或准备待你确认的测量草稿。"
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
  display: flex;
  height: calc(100vh - var(--muri-topbar-height));
  min-height: 640px;
  flex-direction: column;
}
.workspace-surface {
  min-height: 520px;
  flex: 1;
}
@media (max-width: 900px) {
  .ai-page {
    height: auto;
    min-height: calc(100dvh - 54px);
  }
  .workspace-surface {
    min-height: calc(100dvh - 190px);
  }
}
</style>
