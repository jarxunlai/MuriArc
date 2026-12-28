import { mount } from '@vue/test-utils'
import {
  NConfigProvider,
  NDialogProvider,
  NMessageProvider,
  NNotificationProvider,
  NSelect,
  create,
} from 'naive-ui'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthSession, ProjectRole } from '@/domain/models'
import {
  availableProjects,
  currentAuthSession as contextSession,
  currentProjectId,
} from '@/services/projectContext'

const gatewayState = vi.hoisted(() => ({
  gateway: { mode: 'remote' as const, displayName: '共享实验室' },
  currentAuthSession: { value: undefined as AuthSession | undefined },
}))

vi.mock('@/services/gateway', () => gatewayState)
vi.mock('@/components/AiDrawer.vue', () => ({ default: { template: '<div />' } }))

import App from './App.vue'
import WorkspaceShell from './components/WorkspaceShell.vue'

const naive = create({
  components: [
    NConfigProvider,
    NDialogProvider,
    NMessageProvider,
    NNotificationProvider,
    NSelect,
  ],
})

function projectSession(role: ProjectRole): AuthSession {
  return {
    user: {
      id: `user-${role}`,
      labId: 'lab-1',
      displayName: role,
      labRoles: [],
      projectRoles: [{ projectId: 'project-1', role }],
      authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
    },
    csrfAvailable: true,
  }
}

afterEach(() => {
  gatewayState.currentAuthSession.value = undefined
  contextSession.value = undefined
  availableProjects.value = []
  currentProjectId.value = undefined
})

describe('project-scoped navigation shell', () => {
  it('keeps the login page outside the authenticated workspace', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/login', meta: { authShell: true }, component: { template: '<main>登录实验室</main>' } }],
    })
    await router.push('/login')
    const wrapper = mount(App, { global: { plugins: [router] } })
    expect(wrapper.text()).toContain('登录实验室')
    expect(wrapper.find('.app-shell').exists()).toBe(false)
    expect(wrapper.find('.bottom-nav').exists()).toBe(false)
    wrapper.unmount()
  })

  for (const role of ['viewer', 'editor'] as const) {
    it(`shows ${role} the project animal, cage and experiment views`, async () => {
      const session = projectSession(role)
      gatewayState.currentAuthSession.value = session
      contextSession.value = session
      availableProjects.value = [{ id: 'project-1', name: 'Project one' }]
      currentProjectId.value = 'project-1'
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/animals', component: { template: '<div />' } }],
      })
      await router.push('/animals')
      await router.isReady()

      const wrapper = mount(WorkspaceShell, { global: { plugins: [naive, router] } })

      expect(wrapper.find('[data-testid="project-switcher"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="project-scope"]').text()).toBe('Project one')
      expect(wrapper.find('.scope-role').exists()).toBe(role === 'viewer')
      availableProjects.value = [...availableProjects.value, { id: 'project-2', name: 'Project two' }]
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="project-switcher"]').exists()).toBe(true)
      expect(wrapper.text()).toContain('动物档案')
      expect(wrapper.text()).toContain('实验管理')
      expect(wrapper.text()).toContain('笼位视图')
      expect(wrapper.text()).not.toContain('繁育管理')
    })
  }

  it('marks the mobile “更多” entry active on secondary pages it links to', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/cages', '/animals', '/experiments', '/ai', '/settings', '/data']
        .map((path) => ({ path, component: { template: '<div />' } })),
    })
    await router.push('/data')
    await router.isReady()

    const wrapper = mount(WorkspaceShell, { global: { plugins: [naive, router] } })
    const active = () => wrapper.findAll('.bottom-nav .active').map((link) => link.text())
    expect(active()).toEqual(['更多'])

    await router.push('/animals')
    await wrapper.vm.$nextTick()
    expect(active()).toEqual(['动物'])
  })
})
