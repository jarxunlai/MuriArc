<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, ref } from 'vue'
import { dateZhCN, NConfigProvider, NMessageProvider, zhCN } from 'naive-ui'
import { useRoute, useRouter } from 'vue-router'
import { branding } from './branding'
import { themeOverrides } from '@/styles/theme'
import { personalMode } from '@/services/personalSync'

// Anonymous entry needs only the login form. Navigation, the registry controls
// and the assistant are loaded after the route guards resolve the session.
const WorkspaceShell = defineAsyncComponent(() => import('./components/WorkspaceShell.vue'))
const route = useRoute()
const router = useRouter()
const startupFailed = ref(false)
const unsubscribe = router.onError(() => {
  if (!route.matched.length) startupFailed.value = true
})
onBeforeUnmount(unsubscribe)
function reconnect() { window.location.reload() }
</script>

<template>
  <n-config-provider :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="themeOverrides">
    <n-message-provider :max="2" :duration="2400">
      <main v-if="!route.matched.length" class="startup" role="status">
        <img :src="branding.logoMarkPath" alt="" width="44" height="44">
        <strong>{{ branding.productName }}</strong>
        <span v-if="startupFailed && personalMode">请用启动个人版的 Windows 账号打开本机地址，并确认服务正在运行。</span>
        <span v-else>{{ startupFailed ? '暂时无法打开工作台，请检查服务和网络连接。' : '正在连接工作台…' }}</span>
        <button v-if="startupFailed" type="button" @click="reconnect">重新连接</button>
      </main>
      <div v-else-if="route.meta.authShell" class="auth-shell"><router-view /></div>
      <WorkspaceShell v-else />
    </n-message-provider>
  </n-config-provider>
</template>

<style scoped>
.auth-shell { min-height:100dvh; }
.startup { display:flex; min-height:100dvh; flex-direction:column; align-items:center; justify-content:center; gap:10px; padding:24px; color:var(--muri-text-secondary); }
.startup strong { color:var(--muri-text); font-size:22px; }
.startup button { background:var(--muri-primary); color:white; border:0; padding:10px 18px; border-radius:8px; }
</style>
