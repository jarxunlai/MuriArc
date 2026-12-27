<script setup lang="ts">
import { ref } from 'vue'
import { NAlert, NButton, NForm, NFormItem, NInput } from 'naive-ui'
import { currentRuntimeCapabilities, gateway } from '@/services/gateway'
import { passwordPolicyError } from '@/services/passwordStrength'

const props = defineProps<{ initialEmail: string }>()
const emit = defineEmits<{ cancel: []; registered: [email: string] }>()
const email = ref(props.initialEmail)
const displayName = ref('')
const code = ref('')
const password = ref('')
const confirmation = ref('')
const loading = ref(false)
const error = ref('')

async function submit() {
  if (loading.value || !gateway.registerInvited) return
  const address = email.value.trim()
  const name = displayName.value.trim()
  const invitation = code.value.trim()
  const policy = passwordPolicyError(password.value, currentRuntimeCapabilities.value.passwordMinChars)
  if (!name || !address || !invitation) error.value = '请填写受邀邮箱、姓名和邀请码。'
  else if (policy) error.value = policy
  else if (password.value !== confirmation.value) error.value = '两次输入的密码不一致。'
  else if (password.value === invitation) error.value = '请设置与邀请码不同的个人密码。'
  else error.value = ''
  if (error.value) return

  loading.value = true
  try {
    await gateway.registerInvited({ email: address, displayName: name, code: invitation, password: password.value })
    emit('registered', address)
  } catch (reason) {
    const status = (reason as { status?: number } | null)?.status
    error.value = status === 400
      ? '无法注册。请核对受邀邮箱和邀请码，或联系管理员重新邀请。'
      : '暂时无法完成注册。请稍后重试，或用刚设置的密码登录。'
  } finally {
    code.value = ''
    password.value = ''
    confirmation.value = ''
    loading.value = false
  }
}
</script>

<template>
  <div class="registration">
    <h1 id="login-title">受邀注册</h1>
    <p>使用管理员发给你的邀请码加入指定项目。首次加入为只读成员。</p>
    <n-form label-placement="top" :disabled="loading" @submit.prevent="submit">
      <n-form-item label="受邀邮箱">
        <n-input v-model:value="email" placeholder="name@example.org" autofocus maxlength="320"
          :input-props="{ 'aria-label': '受邀邮箱', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: false }" />
      </n-form-item>
      <n-form-item label="显示名称">
        <n-input v-model:value="displayName" maxlength="200" placeholder="你的姓名"
          :input-props="{ 'aria-label': '显示名称', autocomplete: 'name' }" />
      </n-form-item>
      <n-form-item label="邀请码">
        <n-input v-model:value="code" type="password" placeholder="粘贴一次性邀请码" maxlength="128" show-password-on="click"
          :input-props="{ 'aria-label': '邀请码', autocomplete: 'one-time-code', autocapitalize: 'none', spellcheck: false }" />
      </n-form-item>
      <n-form-item label="设置密码">
        <n-input v-model:value="password" type="password" :placeholder="`至少 ${currentRuntimeCapabilities.passwordMinChars} 个字符`"
          maxlength="1024" show-password-on="click" :input-props="{ 'aria-label': '设置密码', autocomplete: 'new-password' }" />
      </n-form-item>
      <n-form-item label="确认密码">
        <n-input v-model:value="confirmation" type="password" placeholder="再次输入个人密码" maxlength="1024"
          show-password-on="click" :input-props="{ 'aria-label': '确认密码', autocomplete: 'new-password' }" />
      </n-form-item>
      <n-alert v-if="error" type="error" :bordered="false" role="alert">{{ error }}</n-alert>
      <n-button type="primary" attr-type="submit" block :loading="loading">注册并加入项目</n-button>
    </n-form>
    <button type="button" class="back-link" :disabled="loading" @click="emit('cancel')">返回登录</button>
  </div>
</template>

<style scoped>
h1 { margin:0 0 7px; font-size:25px; letter-spacing:-.02em; }
p { margin:0 0 18px; color:var(--muri-text-secondary); line-height:1.65; }
.back-link { display:block; color:var(--muri-primary); margin:10px auto 0; border:0; background:none; padding:8px 18px; }
.n-alert { margin:0 0 12px; }
.registration :deep(.n-form-item-feedback-wrapper) { min-height:13px; }
</style>
