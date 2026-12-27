import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import PersonalLoginView from './PersonalLoginView.vue'

const login = vi.hoisted(() => vi.fn())
vi.mock('@/services/gateway', () => ({ gateway: { login } }))

async function render() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', component: PersonalLoginView },
      { path: '/animals', component: { template: '<div />' } },
    ],
  })
  await router.push('/login')
  const view = mount(PersonalLoginView, {
    props: { afterLogin: '/animals' }, global: { plugins: [router] },
  })
  expect(view.text()).toContain('查看登录信息.cmd')
  expect(view.text()).not.toContain('实验室管理员')
  await view.get('input[autocomplete="username"]').setValue(' test@example.invalid ')
  const password = view.get('input[autocomplete="current-password"]')
  await password.setValue('private-input')
  return { view, password, router }
}

describe('Personal sign-in', () => {
  it('uses the session gateway once and resumes the route selected by the router', async () => {
    const { view, password, router } = await render()
    let complete!: () => void
    login.mockReturnValueOnce(new Promise<void>(resolve => { complete = resolve }))
    await view.get('form').trigger('submit')
    await view.get('form').trigger('submit')
    expect(login).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledWith({ email: 'test@example.invalid', password: 'private-input' })
    complete()
    await flushPromises()
    expect(password.element).toHaveProperty('value', '')
    expect(router.currentRoute.value.path).toBe('/animals')
    view.unmount()
  })

  it('clears the password on failure without reflecting a server error', async () => {
    const { view, password, router } = await render()
    login.mockRejectedValueOnce(new Error('private-input'))
    await view.get('form').trigger('submit')
    await flushPromises()
    expect(password.element).toHaveProperty('value', '')
    expect(view.text()).toContain('登录未成功')
    expect(view.text()).not.toContain('private-input')
    expect(router.currentRoute.value.path).toBe('/login')
    view.unmount()
  })
})
