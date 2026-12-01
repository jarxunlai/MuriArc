import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import ChangePasswordView from './ChangePasswordView.vue'

const changePassword = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('@/services/gateway', () => ({
  currentAuthSession: undefined,
  currentRuntimeCapabilities: { value: { passwordMinChars: 8 } },
  gateway: { changePassword },
}))

it('lets the operator correct one local mistake without retyping three passwords', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/change-password', component: ChangePasswordView },
    { path: '/animals', component: { template: '<div />' } },
  ] })
  await router.push('/change-password?redirect=/animals')
  const wrapper = mount(ChangePasswordView, { attachTo: document.body, global: { plugins: [router] } })
  const [current, next, confirmation] = wrapper.findAll('input[type=password]')
  await current.setValue('test-current')
  await next.setValue('test-proposed')
  await confirmation.setValue('typo')
  await wrapper.get('form').trigger('submit')
  expect(changePassword).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(confirmation.element)
  expect((next.element as HTMLInputElement).value).toBe('test-proposed')
  await confirmation.setValue('test-proposed')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(changePassword).toHaveBeenCalledExactlyOnceWith({ currentPassword: 'test-current', newPassword: 'test-proposed' })
  expect(router.currentRoute.value.path).toBe('/animals')
  for (const input of [current, next, confirmation]) expect((input.element as HTMLInputElement).value).toBe('')
  wrapper.unmount()
})
