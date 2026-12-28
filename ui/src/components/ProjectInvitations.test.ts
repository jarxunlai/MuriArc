import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import ProjectInvitations from './ProjectInvitations.vue'

const gateway = vi.hoisted(() => ({
  listInvitations: vi.fn(), issueInvitation: vi.fn(), revokeInvitation: vi.fn(),
}))
vi.mock('@/services/gateway', () => ({ gateway }))
vi.mock('naive-ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('naive-ui')>(),
  useMessage: () => ({ success: vi.fn(), warning: vi.fn() }),
}))

function create() {
  return mount(ProjectInvitations, {
    props: { projects: [{ id: 'p1', name: '项目甲' }] },
    global: { stubs: {
      NModal: defineComponent({
        props: { show: Boolean },
        setup(props, { slots }) {
          return () => props.show ? h('section', { role: 'dialog' }, [slots.default?.(), slots.footer?.()]) : null
        },
      }),
      NSelect: true,
    } },
  })
}

describe('private project invitations', () => {
  beforeEach(() => {
    gateway.listInvitations.mockReset().mockResolvedValue([])
    gateway.issueInvitation.mockReset()
    gateway.revokeInvitation.mockReset()
  })

  it('does not enable issuance if the pending list cannot be checked', async () => {
    gateway.listInvitations.mockRejectedValueOnce(new Error('untrusted details'))
    const wrapper = create()
    try {
      await wrapper.get('button').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('待注册列表加载失败')
      expect(wrapper.text()).not.toContain('untrusted details')
      const submit = wrapper.findAll('button').find(button => button.text().includes('生成邀请码'))!
      expect(submit.attributes('disabled')).toBeDefined()
      expect(gateway.issueInvitation).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('drops a late issue result after page hide and never reopens the secret', async () => {
    let finish!: (issued: object) => void
    gateway.issueInvitation.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const wrapper = create()
    try {
      await wrapper.get('button').trigger('click')
      await flushPromises()
      await wrapper.get('input[aria-label="受邀邮箱"]').setValue('  member@example.org ')
      await wrapper.get('input[aria-label="当前管理员密码"]').setValue('example-only')
      await wrapper.findAll('button').find(button => button.text().includes('生成邀请码'))!.trigger('click')
      expect(gateway.issueInvitation).toHaveBeenCalledWith({
        email: 'member@example.org', projectId: 'p1', currentPassword: 'example-only',
      })
      window.dispatchEvent(new Event('pagehide'))
      finish({ code: 'transient-only', invitation: { email: 'member@example.org', projectName: '项目甲' } })
      await flushPromises()
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      await wrapper.get('button').trigger('click')
      await flushPromises()
      expect(wrapper.find('input[aria-label="一次性邀请码"]').exists()).toBe(false)
      expect(wrapper.get('input[aria-label="当前管理员密码"]').element).toHaveProperty('value', '')
      expect(wrapper.html()).not.toContain('transient-only')
    } finally {
      wrapper.unmount()
    }
  })
})
