<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { connectPersonalSync, personalMode, syncState, usePersonalRefresh } from '@/services/personalSync'
import { useMediaQuery } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import {
  NDialogProvider,
  NDrawer,
  NDrawerContent,
  NSelect,
} from 'naive-ui'
import { Bot, BookOpen, Boxes, Dna, FlaskConical, Images, Menu, Rat, ScrollText, Settings, TableProperties, Users } from '@lucide/vue'
import { branding } from '@/branding'
import { currentAuthSession, gateway } from '@/services/gateway'
import {
  activeProjectRole,
  availableProjects,
  canAdministerAi,
  canImportData,
  canManageMembers as sessionCanManageMembers,
  currentProjectId,
  hasLabRegistryAccess,
  setCurrentProject,
} from '@/services/projectContext'
import AiDrawer from '@/components/AiDrawer.vue'
import QuickLauncher from '@/components/QuickLauncher.vue'
import { routeViewKey } from '@/router/navigation'

const demoPreview = import.meta.env.VITE_MURIARC_GATEWAY === 'demo'
const route = useRoute()
const router = useRouter()

let disconnect: (() => void) | undefined
onMounted(() => {
  if (personalMode) disconnect = connectPersonalSync(() => gateway.renewPersonalSession!())
})
onUnmounted(() => disconnect?.())
usePersonalRefresh(async () => {
  const projects = await gateway.listProjects()
  availableProjects.value = projects
  if (currentProjectId.value && !projects.some(p => p.id === currentProjectId.value)) setCurrentProject()
}, undefined, ['projects'])

const labRegistryAvailable = computed(() => gateway.mode === 'local' || hasLabRegistryAccess())
const animalItems = computed(() => [
  { to: '/cages', label: '笼位视图', icon: Boxes },
  { to: '/animals', label: '动物档案', icon: Rat },
  ...(labRegistryAvailable.value ? [{ to: '/animal-data', label: '动物数据', icon: TableProperties }] : []),
  ...(labRegistryAvailable.value ? [{ to: '/breeding', label: '繁育管理', icon: Dna }] : []),
])
const viewerOnly = computed(() => gateway.mode === 'remote' && !labRegistryAvailable.value
  && activeProjectRole() === 'viewer')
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
const operatorName = computed(() => personalMode ? '个人用户' : gateway.mode === 'local'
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
  delete query.pair
  if (projectId) query.project_id = projectId
  else delete query.project_id
  delete query.action
  const path = projectId && route.name === 'breeding'
    ? '/animals'
    : route.path
  await router.replace({ path, query })
}
</script>

<template>
  <n-dialog-provider>
    <div class="app-shell">
      <aside class="sidebar desktop-only">
        <router-link to="/cages" class="brand" :aria-label="`${branding.productName} 笼位首页`">
          <img :src="branding.logoMarkPath" alt="" />
          <div><strong>{{ branding.productName }}</strong><span>动物研究工作台</span></div>
        </router-link>

        <nav aria-label="主导航">
          <div class="nav-label">动物管理</div>
          <router-link v-for="item in animalItems" :key="item.to" :to="item.to" class="nav-item" :data-dest="item.to" :aria-current="isActive(item.to) ? 'page' : undefined" :class="{ active: isActive(item.to) }">
            <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
          </router-link>
          <div class="nav-label nav-gap">实验与数据</div>
          <router-link v-for="item in experimentItems" :key="item.to" :to="item.to" class="nav-item" :data-dest="item.to" :aria-current="isActive(item.to) ? 'page' : undefined" :class="{ active: isActive(item.to) }">
            <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
          </router-link>
          <div class="nav-label nav-gap">管理与工具</div>
          <router-link v-for="item in toolItems" :key="item.to" :to="item.to" class="nav-item" :data-dest="item.to" :aria-current="isActive(item.to) ? 'page' : undefined" :class="{ active: isActive(item.to) }">
            <component :is="item.icon" :size="18" /><span>{{ item.label }}</span>
          </router-link>
        </nav>

        <div class="sidebar-footer">
          <router-link to="/settings" class="nav-item" data-dest="/settings" :class="{ active: isActive('/settings') }"><Settings :size="18" /><span>设置</span></router-link>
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
            <span v-if="viewerOnly" class="scope-role" title="当前项目的记录仅供查看">只读</span>
          </div>
          <QuickLauncher :destinations="destinations" :manage-registry="labRegistryAvailable"
            :import-allowed="gateway.mode === 'local' || canImportData()" />
          <span v-if="demoPreview" class="demo-note">演示数据 · 刷新后还原</span>
          <div v-else class="topbar-meta">
            <span v-if="personalMode" class="connection personal-sync" :data-state="syncState" role="status">
              {{ syncState === 'live' ? '本机实时同步' : syncState === 'connecting' ? '连接本机中' : '同步中断，正在重连' }}
            </span>
            <span v-else class="connection">{{ gateway.displayName }}</span>
            <template v-if="currentAuthSession"><span class="operator-name desktop-only">{{ operatorName }}</span><span class="avatar" :title="operatorName">{{ avatarInitial }}</span></template>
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
              class="nav-item" :data-dest="item.to" :aria-current="isActive(item.to) ? 'page' : undefined" :class="{ active: isActive(item.to) }" @click="moreOpen = false">
              <component :is="item.icon" :size="18" />{{ item.label }}
            </router-link>
          </nav>
        </n-drawer-content>
      </n-drawer>
      <AiDrawer />
    </div>
  </n-dialog-provider>
</template>

<style scoped>
.personal-sync::before { content: ''; display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; background:var(--muri-warning); }
.personal-sync[data-state="live"]::before { background:var(--muri-success); }
.app-shell { display: flex; min-height: 100vh; background: var(--muri-bg); }
.sidebar { position: fixed; z-index: 20; inset: 0 auto 0 0; display: flex; width: var(--muri-sidebar-width); flex-direction: column; border-right: 1px solid var(--muri-border); background: var(--muri-surface); }
.brand { display: flex; align-items: center; gap: 10px; height: 76px; padding: 14px 17px; }
.brand img { width: 44px; height: 44px; object-fit: contain; }
.brand div { display: flex; min-width: 0; flex-direction: column; }
.brand strong { font-size: 20px; letter-spacing: -0.03em; }
.brand span { overflow: hidden; color: var(--muri-text-tertiary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
nav { padding: 13px 10px; }
.sidebar nav { padding-top:0; overflow-y:auto; scrollbar-width:thin; overscroll-behavior:contain; }
.sidebar { background:linear-gradient(175deg, #f8fbff 0, #f8fafc 65%, #f3f6fa 100%); }
.sidebar nav, .sidebar-footer { padding-inline:12px; }
.sidebar .nav-item { position:relative; color:#445365; font-weight:500; min-height:42px; border-radius:9px; }
.sidebar .nav-item:hover { background:#eaf0f6; color:#162b43; }
.sidebar .nav-item.active { background:#e1edf9; color:var(--muri-primary-pressed); font-weight:600; }
.sidebar .nav-item.active::before { content:''; width:3px; height:16px; border-radius:0 3px 3px 0; background:var(--muri-primary); position:absolute; left:0; }
.sidebar .nav-item svg { flex:none; stroke-width:1.8; }
.sidebar .nav-label { padding-top:14px; color:#637284; font-size:12px; letter-spacing:.04em; }
@media (hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference) {
  .nav-item:is(:hover,:focus-visible) svg { transform-origin:50% 60%; animation:nav-lift .28s cubic-bezier(.25,.75,.28,1); }
  .nav-item:is([data-dest="/settings"],[data-dest="/breeding"]):is(:hover,:focus-visible) svg { animation-name:nav-turn; }
  .nav-item[data-dest="/experiments"]:is(:hover,:focus-visible) svg { animation-name:nav-flask; }
  .nav-item[data-dest="/ai"]:is(:hover,:focus-visible) :deep(svg path:last-child) { transform-box:fill-box; transform-origin:center; animation:nav-blink .33s ease-out; }
  @keyframes nav-lift { 45% { transform:translateY(-2px); } }
  @keyframes nav-turn { 50% { transform:rotate(26deg); } }
  @keyframes nav-flask { 30% { transform:rotate(-12deg); } 70% { transform:rotate(9deg); } }
  @keyframes nav-blink { 45% { transform:scaleY(.15); } }
}
.nav-label { padding: 7px 10px 6px; color: var(--muri-text-tertiary); font-size: 11px; font-weight: 600; letter-spacing: 0.08em; }
.nav-gap { margin-top: 8px; }
.nav-item { display: flex; align-items: center; gap: 11px; min-height: 40px; margin: 2px 0; padding: 0 11px; border-radius: var(--muri-radius-sm); color: var(--muri-text-secondary); font-weight: 500; transition: color var(--muri-transition-fast), background var(--muri-transition-fast); }
.nav-item:hover { color: var(--muri-text); background: var(--muri-surface-hover); }
.nav-item.active { color: var(--muri-text); background: var(--muri-surface-sunken); font-weight: 500; }
.sidebar-footer { margin-top: auto; padding: 10px; border-top: 1px solid var(--muri-border); }
.workspace { display: flex; width: calc(100% - var(--muri-sidebar-width)); min-height: 100vh; margin-left: var(--muri-sidebar-width); flex-direction: column; }
.topbar { position: sticky; z-index: 15; top: 0; display: flex; height: var(--muri-topbar-height); align-items: center; justify-content: space-between; padding: 0 24px; border-bottom: 1px solid var(--muri-border); background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(10px); }
.topbar > div { display: flex; align-items: center; gap: 9px; }
.topbar-meta { gap: 12px !important; margin-left:auto; }
.topbar { gap:18px; }
.topbar-context { min-width:0; }
.topbar-context:empty { display:none; }
.scope-role { flex:none; padding:2px 7px; color:#31567b; background:#e9f2fb; border-radius:6px; font-size:12px; font-weight:500; }
.topbar-context .project-switcher { min-width:0; }
.connection { font-variant-numeric:tabular-nums; }
.demo-note { margin-left:auto; border-radius:7px; padding:5px 9px; font-size:12px; font-weight:500; background:#e4f5f1; color:#126051; }
@media (max-width:900px) {
  .demo-note { margin-inline:auto; padding:4px 6px; font-size:11px; }
  .topbar:has(.demo-note) > button { order:1; }
}
.topbar .avatar { background:var(--muri-primary-soft); color:var(--muri-primary-pressed); font-weight:600; }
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
  .topbar { height: 56px; padding: 0 12px; gap:8px; }
  .topbar-context { margin-left:auto; min-width:0; }
  .topbar-meta { display:none !important; }
  .topbar > button { flex:none; }
  .topbar .project-switcher { max-width:calc(100vw - 182px); }
  .mobile-brand { gap: 7px !important; }
  .mobile-brand img { width: 30px; height: 30px; object-fit: contain; }
  .mobile-brand strong { font-size: 16px; }
  .connection { font-size: 11px; }
  .project-switcher { width: min(210px, 44vw); }
  .avatar { display: none; }
  .bottom-nav { position: fixed; z-index: 30; inset: auto 0 0; display: flex; height: calc(62px + env(safe-area-inset-bottom)); align-items: flex-start; justify-content: space-around; padding: 6px 5px env(safe-area-inset-bottom); border-top: 1px solid var(--muri-border); background: rgba(255,255,255,.97); box-shadow: 0 -6px 22px rgba(30,53,76,.06); backdrop-filter: blur(12px); }
  .bottom-nav :is(a, button) { display: flex; min-width: 52px; min-height: 48px; align-items: center; justify-content: center; flex-direction: column; gap: 2px; border-radius: var(--muri-radius-sm); color: var(--muri-text-tertiary); font-size: 11px; }
  .bottom-nav :is(a, button).active { color: var(--muri-primary-pressed); font-weight:600; background: var(--muri-primary-soft); }
}
@media (max-width: 430px) {
  .connection { display: none; }
  .project-switcher { width: min(200px, 55vw); }
}
</style>
