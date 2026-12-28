<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { NAlert, NButton, NFormItem, NInput, NModal, NSelect, useMessage } from 'naive-ui'
import { Copy, MailPlus } from '@lucide/vue'
import type { ProjectInvitation, ProjectSummary } from '@/domain/models'
import { gateway } from '@/services/gateway'

const props = defineProps<{ projects: ProjectSummary[]; selected?: string }>()
const message = useMessage()
const open = ref(false)
const email = ref('')
const projectId = ref<string | null>(null)
const password = ref('')
const busy = ref(false)
const loaded = ref(false)
const error = ref('')
const pending = ref<ProjectInvitation[]>([])
const cancelling = ref<ProjectInvitation>()
const issued = ref<{ invitation: ProjectInvitation; code: string }>()
const options = computed(() => props.projects.map(({ id, name }) => ({ label: name, value: id })))
const title = computed(() => issued.value ? '邀请码已生成' : cancelling.value ? '撤销邀请' : '邀请成员注册')
let generation = 0

function close() {
  generation++
  open.value = false
  loaded.value = false
  issued.value = undefined
  cancelling.value = undefined
  pending.value = []
  email.value = password.value = error.value = ''
  busy.value = false
}
window.addEventListener('pagehide', close)
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', close)
  close()
})

async function show() {
  if (busy.value || !gateway.listInvitations) return
  const current = ++generation
  projectId.value = props.selected ?? (props.projects.length === 1 ? props.projects[0].id : null)
  open.value = true
  busy.value = true
  try {
    const invitations = await gateway.listInvitations()
    if (generation === current) {
      pending.value = invitations
      loaded.value = true
    }
  } catch {
    if (generation === current) error.value = '待注册列表加载失败。请关闭后重试。'
  } finally {
    if (generation === current) busy.value = false
  }
}

function selectCancellation(entry?: ProjectInvitation) {
  cancelling.value = entry
  error.value = password.value = ''
}

async function submit() {
  if (busy.value || !loaded.value || !gateway.issueInvitation || !gateway.revokeInvitation) return
  const current = generation
  const cancel = cancelling.value
  const selected = projectId.value
  const address = email.value.trim()
  if (!cancel && (!selected || !/^[^\s@]+@[^\s@]+$/.test(address))) {
    error.value = '请填写有效邮箱并选择一个项目。'
    return
  }
  if (!password.value) {
    error.value = '请用当前管理员密码确认。'
    return
  }
  error.value = ''
  busy.value = true
  try {
    if (cancel) {
      await gateway.revokeInvitation(cancel.id, { expectedRevision: cancel.revision, currentPassword: password.value })
      if (current !== generation) return
      pending.value = pending.value.filter(invitation => invitation.id !== cancel.id)
      selectCancellation()
      message.success('邀请已撤销')
    } else if (selected) {
      const result = await gateway.issueInvitation({ email: address, projectId: selected, currentPassword: password.value })
      if (current === generation) issued.value = result
    }
  } catch (reason) {
    if (current !== generation) return
    const status = (reason as { status?: number } | null)?.status
    if (status === 403) error.value = '请核对管理员密码和当前权限。'
    else if (status === 409) error.value = cancel ? '邀请状态已变化。请关闭并重新查看。'
      : '邮箱已有账号或待处理邀请，或邀请数量已达上限。请先检查成员和邀请列表。'
    else if (status === 404) error.value = '项目不可用。请刷新并选择进行中的项目。'
    else error.value = '操作未确认。请关闭并重新查看邀请列表。'
  } finally {
    if (current === generation) {
      password.value = ''
      busy.value = false
    }
  }
}

async function copyCode() {
  if (!issued.value) return
  try {
    await navigator.clipboard.writeText(issued.value.code)
    message.success('已复制邀请码，请仅私下交给受邀成员')
  } catch {
    message.warning('此浏览器无法自动复制。请显示邀请码并手动复制。')
  }
}

function localTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
}
</script>

<template>
  <n-button type="primary" @click="show"><template #icon><MailPlus :size="17" /></template>邀请注册</n-button>
  <n-modal :show="open" preset="card" :title="title" class="dialog-card invitation"
    :mask-closable="!busy && !issued" :close-on-esc="!busy && !issued" :closable="!busy"
    @update:show="(visible: boolean) => { if (!visible && !busy) close() }">
    <template v-if="issued">
      <p class="summary"><strong>{{ issued.invitation.email }}</strong><br>
        {{ issued.invitation.projectName }} · 只读 · {{ localTime(issued.invitation.expiresAt) }} 到期</p>
      <n-alert type="warning" :bordered="false">关闭后无法再次查看。请通过私密渠道将邀请码交给本人，不要发到群聊。</n-alert>
      <div class="code">
        <n-input type="password" readonly show-password-on="click" :value="issued.code"
          :input-props="{ 'aria-label': '一次性邀请码', autocomplete: 'off' }" />
        <n-button secondary @click="copyCode"><template #icon><Copy :size="15" /></template>复制</n-button>
      </div>
      <small>成员在登录页选择“受邀注册”，输入上方邮箱、邀请码和自己的密码。系统不会自动发邮件。</small>
    </template>
    <template v-else-if="!loaded && !busy">
      <n-alert role="alert" type="error" :bordered="false">{{ error }}</n-alert>
    </template>
    <template v-else>
      <p v-if="cancelling" class="summary">撤销 <strong>{{ cancelling.email }}</strong> 加入“{{ cancelling.projectName }}”的邀请后，原邀请码立即失效。</p>
      <template v-else>
        <p class="summary">新成员自行设置密码，只能查看指定项目。邀请码在 24 小时内有效，仅可使用一次。</p>
        <n-form-item label="受邀邮箱" label-placement="top">
          <n-input v-model:value="email" :disabled="busy" maxlength="320" placeholder="name@example.org"
            :input-props="{ 'aria-label': '受邀邮箱', inputmode: 'email', autocomplete: 'off', spellcheck: false }" />
        </n-form-item>
        <n-form-item label="科研项目" label-placement="top">
          <n-select v-model:value="projectId" aria-label="受邀项目" :disabled="busy" :options="options"
            :placeholder="options.length ? '选择一个项目' : '请先在实验管理创建项目'" />
        </n-form-item>
      </template>
      <n-form-item label="当前管理员密码" label-placement="top">
        <n-input v-model:value="password" type="password" :disabled="busy" show-password-on="click"
          :input-props="{ 'aria-label': '当前管理员密码', autocomplete: 'current-password' }" @keyup.enter="submit" />
      </n-form-item>
      <n-alert v-if="error" role="alert" type="error" :bordered="false">{{ error }}</n-alert>
      <section v-if="!cancelling && pending.length" aria-label="待注册">
        <h3>待注册 · {{ pending.length }}</h3>
        <article v-for="invite in pending" :key="invite.id">
          <div><b>{{ invite.email }}</b><small>{{ invite.projectName }} · {{ localTime(invite.expiresAt) }} 到期</small></div>
          <n-button secondary size="small" :disabled="busy" @click="selectCancellation(invite)">撤销</n-button>
        </article>
      </section>
    </template>
    <template #footer>
      <div class="dialog-actions">
        <n-button v-if="issued" type="primary" @click="close">完成</n-button>
        <template v-else>
          <n-button :disabled="busy" @click="cancelling ? selectCancellation() : close()">{{ cancelling ? '返回' : '关闭' }}</n-button>
          <n-button :type="cancelling ? 'warning' : 'primary'" :loading="busy" :disabled="!loaded || (!cancelling && !options.length)" @click="submit">
            {{ cancelling ? '确认撤销' : '生成邀请码' }}
          </n-button>
        </template>
      </div>
    </template>
  </n-modal>
</template>

<style scoped>
.invitation { --muri-dialog-width:520px; }
.summary { margin:0 0 16px; color:var(--muri-text-secondary); line-height:1.65; overflow-wrap:anywhere; }
.summary strong { color:var(--muri-text); }
.code, .dialog-actions, article { display:flex; gap:10px; align-items:center; }
.code { margin:16px 0 9px; }
.code .n-input { min-width:0; }
.dialog-actions { justify-content:flex-end; }
small { display:block; color:var(--muri-text-secondary); font-size:12px; line-height:1.6; }
h3 { font-size:14px; margin:12px 0 6px; }
article { justify-content:space-between; border-top:1px solid var(--muri-border); padding:10px 0; overflow-wrap:anywhere; }
article div { min-width:0; }
</style>
