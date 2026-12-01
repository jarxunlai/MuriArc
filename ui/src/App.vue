<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import {
  dateZhCN,
  NConfigProvider,
  NDialogProvider,
  NDrawer,
  NDrawerContent,
  NMessageProvider,
  NNotificationProvider,
  NSelect,
  zhCN,
} from 'naive-ui'
import { Bot, BookOpen, Boxes, Dna, FlaskConical, Images, Menu, Rat, ScrollText, Settings, TableProperties, Users } from '@lucide/vue'
import { branding } from './branding'
import { currentAuthSession, gateway } from '@/services/gateway'
import {
  availableProjects,
  canAdministerAi,
  canManageMembers as sessionCanManageMembers,
  currentProjectId,
  hasLabRegistryAccess,
  setCurrentProject,
} from '@/services/projectContext'
import AiDrawer from '@/components/AiDrawer.vue'
import { routeViewKey } from '@/router/navigation'
import { themeOverrides } from '@/styles/theme'

const route = useRoute()
const router = useRouter()

const labRegistryAvailable = computed(() => gateway.mode === 'local' || hasLabRegistryAccess())
const animalItems = computed(() => [
  { to: '/cages', label: '笼位视图', icon: Boxes },
  { to: '/animals', label: '动物档案', icon: Rat },
  ...(labRegistryAvailable.value ? [{ to: '/animal-data', label: '动物数据', icon: TableProperties }] : []),
  ...(labRegistryAvailable.value ? [{ to: '/breeding', label: '繁育管理', icon: Dna }] : []),
])
const canManageLabAi = computed(() => gateway.mode === 'remote' && canAdministerAi())
const canManageMembers = computed(() => gateway.mode === 'remote' && sessionCanManageMembers())
const experimentItems = [
  { to: '/experiments', label: '实验管理', icon: FlaskConical },
  { to: '/data', label: '数据中心', icon: TableProperties },
  { to: '/library', label: '项目资料库', icon: BookOpen },
]
const toolItems = computed(() => [
  { to: '/operations', label: '活动记录', icon: ScrollText },
  { to: '/ai', label: 'AI 助手', icon: Bot },
  { to: '/ai/images', label: '私人 AI 图片', icon: Images },
  ...(canManageMembers.value ? [{ to: '/members', label: '成员管理', icon: Users }] : []),
  ...(canManageLabAi.value ? [
    { to: '/admin/ai', label: 'AI 管理', icon: Bot },
  ] : []),
])
const mobileItems = [
  { to: '/cages', label: '笼位', icon: Boxes },
  { to: '/animals', label: '动物', icon: Rat },
  { to: '/experiments', label: '实验', icon: FlaskConical },
  { to: '/ai', label: 'AI', icon: Bot },

]
const LAB_REGISTRY = '__lab_registry__'
const projectOptions = computed(() => [
  ...(labRegistryAvailable.value ? [{ label: '全实验室动物档案', value: LAB_REGISTRY }] : []),
  ...availableProjects.value.map((project) => ({ label: project.name, value: project.id })),
])
const selectedProjectValue = computed(() => currentProjectId.value ?? LAB_REGISTRY)
const operatorName = computed(() => gateway.mode === 'local'
  ? '本地'
  : (currentAuthSession.value?.user.displayName || '共享用户'))
const avatarInitial = computed(() => operatorName.value.trim().charAt(0) || '用')
const viewKey = computed(() => routeViewKey(route, currentProjectId.value))
const moreOpen = ref(false)
const mobileLayout = useMediaQuery('(max-width: 900px)')
const destinations = computed(() => [
  ...animalItems.value, ...experimentItems, ...toolItems.value,
  { to: '/settings', label: '设置', icon: Settings },
])
const moreItems = computed(() => destinations.value.filter((item) =>
  !mobileItems.some((primary) => primary.to === item.to)))
// Choose the closest destination, so /ai/images does not also highlight /ai.
const activePath = computed(() => destinations.value
  .filter((item) => route.path === item.to || route.path.startsWith(item.to + '/'))
  .reduce((best, item) => item.to.length > best.length ? item.to : best, ''))
const isActive = (to: string) => activePath.value === to
watch([() => route.fullPath, mobileLayout], () => { moreOpen.value = false })

async function changeProject(value: string) {
  const projectId = value === LAB_REGISTRY ? undefined : value
  setCurrentProject(projectId)
  const query = { ...route.query }
  delete query.animal
  if (projectId) query.project_id = projectId
  else delete query.project_id
  const path = projectId && route.name === 'breeding'
    ? '/animals'
    : route.path
  await router.replace({ path, query })
}
</script>

<template>
  <n-config-provider :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="themeOverrides">
    <n-message-provider><n-dialog-provider><n-notification-provider>
      <div v-if="route.meta.authShell" class="auth-shell"><router-view /></div>
      <div v-else class="app-shell">
        <aside class="sidebar desktop-only">
          <router-link to="/cages" class="brand" :aria-label="`${branding.productName} 笼位首页`">
            <img :src="branding.logoMarkPath" alt="" />
            <div><strong>{{ branding.productName }}</strong><span>Animal research manager</span></div>
          </router-link>

          <nav aria-label="主导航">
            <div class="nav-label">动物管理</div>
            <router-link v-for="item in animalItems" :key="item.to" :to="item.to" class="nav-item" :class="{ active: isActive(item.to) }">
              <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
            </router-link>
            <div class="nav-label nav-gap">实验与数据</div>
            <router-link v-for="item in experimentItems" :key="item.to" :to="item.to" class="nav-item" :class="{ active: isActive(item.to) }">
              <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
            </router-link>
            <div class="nav-label nav-gap">管理与工具</div>
            <router-link v-for="item in toolItems" :key="item.to" :to="item.to" class="nav-item" :class="{ active: isActive(item.to) }">
              <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
            </router-link>
          </nav>

          <div class="sidebar-footer">
            <router-link to="/settings" class="nav-item" :class="{ active: isActive('/settings') }"><Settings :size="18" /><span>设置</span></router-link>
          </div>
        </aside>

        <div class="workspace">
          <header class="topbar">
            <div class="mobile-brand mobile-only"><img :src="branding.logoMarkPath" alt="" /><strong>{{ branding.productName }}</strong></div>
            <!-- The page header owns the title; the top bar carries working context only. -->
            <div class="topbar-context">
              <n-select
                v-if="gateway.mode === 'remote' && projectOptions.length > 1"
                class="project-switcher"
                data-testid="project-switcher"
                :value="selectedProjectValue"
                :options="projectOptions"
                size="small"
                aria-label="项目范围"
                @update:value="changeProject"
              />
              <span v-else-if="gateway.mode === 'remote' && projectOptions.length === 1"
                class="scope-label" data-testid="project-scope" :title="projectOptions[0].label">{{ projectOptions[0].label }}</span>
            </div>
            <div class="topbar-meta">
              <span class="connection">{{ gateway.displayName }}</span><template v-if="currentAuthSession"><span class="operator-name desktop-only">{{ operatorName }}</span><span class="avatar" :title="operatorName">{{ avatarInitial }}</span></template>
            </div>
          </header>

          <main class="main-content">
            <router-view v-slot="{ Component }">
              <transition name="route" mode="out-in"><component :is="Component" :key="viewKey" /></transition>
            </router-view>
          </main>
        </div>

        <nav class="bottom-nav mobile-only" aria-label="移动端主导航">
          <router-link v-for="item in mobileItems" :key="item.to" :to="item.to" :class="{ active: isActive(item.to) }">
            <component :is="item.icon" :size="20" /><span>{{ item.label }}</span>
          </router-link>
          <button type="button" aria-haspopup="dialog" :aria-expanded="moreOpen"
            :class="{ active: moreOpen || moreItems.some((item) => isActive(item.to)) }" @click="moreOpen = !moreOpen">
            <Menu :size="20" /><span>更多</span>
          </button>
        </nav>
        <n-drawer v-model:show="moreOpen" placement="bottom" height="min(75dvh, 21rem)" :auto-focus="true">
          <n-drawer-content title="更多页面" closable>
            <nav class="more-destinations" aria-label="更多页面">
              <router-link v-for="item in moreItems" :key="item.to" :to="item.to"
                class="nav-item" :class="{ active: isActive(item.to) }" @click="moreOpen = false">
                <component :is="item.icon" :size="18" />{{ item.label }}
              </router-link>
            </nav>
          </n-drawer-content>
        </n-drawer>
        <AiDrawer />
      </div>
    </n-notification-provider></n-dialog-provider></n-message-provider>
  </n-config-provider>
</template>

<style scoped>
.app-shell { display: flex; min-height: 100vh; background: var(--muri-bg); }
.auth-shell { min-height: 100vh; }
.sidebar { position: fixed; z-index: 20; inset: 0 auto 0 0; display: flex; width: var(--muri-sidebar-width); flex-direction: column; border-right: 1px solid var(--muri-border); background: var(--muri-surface); }
.brand { display: flex; align-items: center; gap: 10px; height: 74px; padding: 13px 17px; border-bottom: 1px solid var(--muri-border); }
.brand img { width: 44px; height: 44px; object-fit: contain; }
.brand div { display: flex; min-width: 0; flex-direction: column; }
.brand strong { font-size: 20px; letter-spacing: -0.03em; }
.brand span { overflow: hidden; color: var(--muri-text-tertiary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
nav { padding: 13px 10px; }
.nav-label { padding: 7px 10px 6px; color: var(--muri-text-tertiary); font-size: 11px; font-weight: 600; letter-spacing: 0.08em; }
.nav-gap { margin-top: 8px; }
.nav-item { display: flex; align-items: center; gap: 11px; min-height: 40px; margin: 2px 0; padding: 0 11px; border-radius: var(--muri-radius-sm); color: var(--muri-text-secondary); font-weight: 500; transition: color var(--muri-transition-fast), background var(--muri-transition-fast); }
.nav-item:hover { color: var(--muri-text); background: var(--muri-surface-hover); }
.nav-item.active { color: var(--muri-text); background: var(--muri-surface-sunken); font-weight: 500; }
.sidebar-footer { margin-top: auto; padding: 10px; border-top: 1px solid var(--muri-border); }
.workspace { display: flex; width: calc(100% - var(--muri-sidebar-width)); min-height: 100vh; margin-left: var(--muri-sidebar-width); flex-direction: column; }
.topbar { position: sticky; z-index: 15; top: 0; display: flex; height: var(--muri-topbar-height); align-items: center; justify-content: space-between; padding: 0 24px; border-bottom: 1px solid var(--muri-border); background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(10px); }
.topbar > div { display: flex; align-items: center; gap: 9px; }
.topbar-meta { gap: 16px !important; }
.project-switcher { width: min(260px, 30vw); }
.connection { display: flex; align-items: center; gap: 7px; color: var(--muri-text-secondary); font-size: 12px; }
.operator-name { max-width: 150px; overflow: hidden; color: var(--muri-text-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.avatar { display: grid; width: 30px; height: 30px; place-items: center; border-radius: 50%; color: var(--muri-text-secondary); background: var(--muri-surface-sunken); font-size: 12px; font-weight: 500; }
.main-content { flex: 1; min-width: 0; }
.scope-label { max-width: 40vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more-destinations { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 0 0 env(safe-area-inset-bottom); }
.bottom-nav { display: none; }
.bottom-nav button { background: none; border: 0; font: inherit; cursor: pointer; }
@media (max-width: 900px) {
  .workspace { width: 100%; margin-left: 0; }
  .topbar { height: 54px; padding: 0 14px; }
  .mobile-brand { gap: 7px !important; }
  .mobile-brand img { width: 30px; height: 30px; object-fit: contain; }
  .mobile-brand strong { font-size: 16px; }
  .connection { font-size: 11px; }
  .project-switcher { width: min(210px, 44vw); }
  .avatar { display: none; }
  .bottom-nav { position: fixed; z-index: 30; inset: auto 0 0; display: flex; height: calc(62px + env(safe-area-inset-bottom)); align-items: flex-start; justify-content: space-around; padding: 6px 5px env(safe-area-inset-bottom); border-top: 1px solid var(--muri-border); background: rgba(255,255,255,.97); box-shadow: 0 -6px 22px rgba(30,53,76,.06); backdrop-filter: blur(12px); }
  .bottom-nav :is(a, button) { display: flex; min-width: 52px; min-height: 48px; align-items: center; justify-content: center; flex-direction: column; gap: 2px; border-radius: var(--muri-radius-sm); color: var(--muri-text-tertiary); font-size: 11px; }
  .bottom-nav :is(a, button).active { color: var(--muri-text); background: var(--muri-surface-sunken); }
}
@media (max-width: 430px) {
  .connection { display: none; }
  .project-switcher { width: min(200px, 55vw); }
}
</style>
