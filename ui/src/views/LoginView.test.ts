import { flushPromises, mount } from '@vue/test-utils'
import { create, NAlert, NButton, NForm, NFormItem, NInput } from 'naive-ui'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import LoginView from './LoginView.vue'

const gatewayMock = vi.hoisted(() => ({
  mode: 'remote' as const,
  displayName: '共享实验室',
  login: vi.fn(),
  registerInvited: vi.fn(),
}))

const capabilities = vi.hoisted(() => ({ value: { invitationRegistration: false, passwordMinChars: 8 } }))
vi.mock('@/services/gateway', () => ({ gateway: gatewayMock, currentRuntimeCapabilities: capabilities }))

const naive = create({ components: [NAlert, NButton, NForm, NFormItem, NInput] })

describe('Remote LoginView', () => {
  beforeEach(() => {
    capabilities.value.invitationRegistration = false
    gatewayMock.registerInvited.mockReset().mockResolvedValue(undefined)
    gatewayMock.login.mockReset().mockResolvedValue({
      user: {
        id: 'user-1', labId: 'lab-1', displayName: '研究员',
        labRoles: ['animal_manager'], projectRoles: [], authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
      },
      csrfAvailable: true,
    })
  })

  it('submits credentials only to the gateway, clears the password, and returns to a safe route', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', component: LoginView },
        { path: '/animals', component: { template: '<div />' } },
      ],
    })
    await router.push('/login?redirect=%2Fanimals%3Fproject_id%3Dproject-1')
    await router.isReady()
    const storage = vi.spyOn(Storage.prototype, 'setItem')
    const wrapper = mount(LoginView, { global: { plugins: [naive, router] } })

    await wrapper.get('input[autocomplete="username"]').setValue(' researcher@example.org ')
    await wrapper.get('input[autocomplete="current-password"]').setValue('not-persisted')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(gatewayMock.login).toHaveBeenCalledWith({
      email: 'researcher@example.org',
      password: 'not-persisted',
    })
    expect(wrapper.get('input[autocomplete="current-password"]').element).toHaveProperty('value', '')
    expect(storage).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/animals?project_id=project-1')
    storage.mockRestore()
  })

  it('does not advertise registration on a server without invitation support', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/login', component: LoginView }] })
    await router.push('/login')
    const wrapper = mount(LoginView, { global: { plugins: [naive, router] } })
    expect(wrapper.find('.register-link').exists()).toBe(false)
    expect(wrapper.text()).toContain('联系实验室管理员')
  })

  it('keeps invitation secrets out of routes and storage, then requires a personal login', async () => {
    capabilities.value.invitationRegistration = true
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/login', component: LoginView }] })
    await router.push('/login')
    const wrapper = mount(LoginView, { global: { plugins: [naive, router] } })
    const stored = vi.spyOn(Storage.prototype, 'setItem')
    try {
      await wrapper.get('input[autocomplete="username"]').setValue('  member@example.org  ')
      await wrapper.get('input[autocomplete="current-password"]').setValue('prior-login-attempt')
      await wrapper.get('.register-link').trigger('click')
      expect(wrapper.text()).toContain('只读成员')
      await wrapper.get('input[aria-label="显示名称"]').setValue('  成员甲 ')
      const code = wrapper.get('input[aria-label="邀请码"]')
      const password = wrapper.get('input[aria-label="设置密码"]')
      const confirm = wrapper.get('input[aria-label="确认密码"]')
      await code.setValue('invitation-placeholder')
      await password.setValue('personal-password')
      await confirm.setValue('different')
      await wrapper.get('form').trigger('submit')
      expect(gatewayMock.registerInvited).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('密码不一致')
      await confirm.setValue('personal-password')
      gatewayMock.registerInvited.mockRejectedValueOnce({ status: 400, message: 'do not echo backend content' })
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.text()).toContain('请核对受邀邮箱')
      expect(wrapper.text()).not.toContain('do not echo')
      for (const input of [code, password, confirm]) expect(input.element).toHaveProperty('value', '')
      await code.setValue('second-placeholder')
      await password.setValue('personal-password')
      await confirm.setValue('personal-password')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(gatewayMock.registerInvited).toHaveBeenLastCalledWith({
        email: 'member@example.org', displayName: '成员甲', code: 'second-placeholder', password: 'personal-password',
      })
      expect(wrapper.text()).toContain('注册成功')
      expect(wrapper.get('input[autocomplete="username"]').element).toHaveProperty('value', 'member@example.org')
      expect(wrapper.get('input[autocomplete="current-password"]').element).toHaveProperty('value', '')
      expect(gatewayMock.login).not.toHaveBeenCalled()
      expect(router.currentRoute.value.fullPath).toBe('/login')
      expect(stored).not.toHaveBeenCalled()
    } finally {
      stored.mockRestore()
      wrapper.unmount()
    }
  })

  it('keeps a typed password when only the email is missing before a request', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/login', component: LoginView }] })
    await router.push('/login')
    const wrapper = mount(LoginView, { attachTo: document.body, global: { plugins: [naive, router] } })
    const password = wrapper.get('input[autocomplete="current-password"]')
    await password.setValue('local-form-only')
    await wrapper.get('form').trigger('submit')
    expect(gatewayMock.login).not.toHaveBeenCalled()
    expect(password.element).toHaveProperty('value', 'local-form-only')
    expect(document.activeElement).toBe(wrapper.get('input[autocomplete="username"]').element)
    wrapper.unmount()
  })

  it('rejects an external redirect target', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', component: LoginView },
        { path: '/cages', component: { template: '<div />' } },
      ],
    })
    await router.push('/login?redirect=https%3A%2F%2Fevil.example')
    await router.isReady()
    const wrapper = mount(LoginView, { global: { plugins: [naive, router] } })

    await wrapper.get('input[autocomplete="username"]').setValue('researcher@example.org')
    await wrapper.get('input[autocomplete="current-password"]').setValue('not-persisted')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/cages')
  })

  it('sends a pure Project Viewer to the scoped animal workspace after login', async () => {
    gatewayMock.login.mockResolvedValueOnce({
      user: {
        id: 'viewer-1', labId: 'lab-1', displayName: 'Viewer', labRoles: [],
        projectRoles: [{ projectId: 'project-1', role: 'viewer' }],
        authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
      },
      csrfAvailable: true,
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', component: LoginView },
        { path: '/animals', component: { template: '<div />' } },
        { path: '/cages', component: { template: '<div />' } },
      ],
    })
    await router.push('/login')
    await router.isReady()
    const wrapper = mount(LoginView, { global: { plugins: [naive, router] } })

    await wrapper.get('input[autocomplete="username"]').setValue('viewer@example.org')
    await wrapper.get('input[autocomplete="current-password"]').setValue('not-persisted')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/animals')
  })
})
