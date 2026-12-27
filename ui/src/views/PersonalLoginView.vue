<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, KeyRound, LockKeyhole, Mail } from '@lucide/vue'
import { NAlert, NButton, NInput } from 'naive-ui'
import { branding } from '@/branding'
import { gateway } from '@/services/gateway'

const props = defineProps<{ afterLogin: string }>()
const router = useRouter()
const email = ref('')
const password = ref('')
const pending = ref(false)
const error = ref('')

async function signIn() {
  if (pending.value || !gateway.login) return
  error.value = ''
  pending.value = true
  try {
    await gateway.login({ email: email.value.trim(), password: password.value })
    // The same router guard enforces session state, password changes and project access.
    await router.replace(props.afterLogin)
  } catch {
    error.value = '登录未成功。请核对本机邮箱和密码，并确认个人版服务仍在运行。'
  } finally {
    password.value = ''
    pending.value = false
  }
}
</script>

<template>
  <main class="personal">
    <section aria-labelledby="personal-title">
      <header>
        <img :src="branding.logoMarkPath" width="42" height="42" alt="">
        <strong>{{ branding.productName }}</strong>
        <span>个人版预览</span>
      </header>
      <h1 id="personal-title">登录个人空间</h1>
      <p>桌面和浏览器共用本机数据。保存后，在另一个窗口刷新即可查看。</p>
      <form @submit.prevent="signIn">
        <label for="personal-email">邮箱</label>
        <n-input v-model:value="email" size="large" :disabled="pending" placeholder="输入本机账号邮箱"
          :input-props="{ id: 'personal-email', name: 'email', autocomplete: 'username', inputmode: 'email', required: true, spellcheck: false }">
          <template #prefix><Mail :size="17" aria-hidden="true" /></template>
        </n-input>
        <label for="personal-password">密码</label>
        <n-input v-model:value="password" size="large" type="password" show-password-on="click"
          :disabled="pending" placeholder="输入密码"
          :input-props="{ id: 'personal-password', name: 'password', autocomplete: 'current-password', required: true }">
          <template #prefix><LockKeyhole :size="17" aria-hidden="true" /></template>
        </n-input>
        <n-alert v-if="error" type="error" role="alert" :bordered="false">{{ error }}</n-alert>
        <n-button block type="primary" size="large" attr-type="submit" :loading="pending">
          登录 <ArrowRight :size="17" aria-hidden="true" />
        </n-button>
      </form>
      <aside>
        <KeyRound :size="17" aria-hidden="true" />
        <p>在桌面窗口底部点“查看登录信息”，或双击程序目录中的“查看登录信息.cmd”。</p>
      </aside>
    </section>
    <small>仅限合成数据试用</small>
  </main>
</template>

<style scoped>
.personal {
  min-height: 100dvh; padding: clamp(16px, 4vh, 44px) 16px; display: grid;
  align-content: center; justify-items: center; gap: 16px;
  background: radial-gradient(ellipse at 30% 20%, #e3f0fc, transparent 65%),
              radial-gradient(ellipse at 90% 100%, #e2f6f3, transparent 64%), var(--muri-bg);
}
section {
  width: min(440px, 100%); padding: clamp(22px, 5vw, 38px);
  background: var(--muri-surface); border: 1px solid #dce5ed; border-radius: 22px;
  box-shadow: 0 16px 52px #1b507a12;
}
header { display: flex; align-items: center; gap: 10px; }
strong { font-size: 21px; letter-spacing: -.5px; }
header span { margin-left: auto; font-size: 13px; color: var(--muri-primary); }
h1 { font-size: 26px; line-height: 1.35; margin: 26px 0 8px; }
p, small { color: var(--muri-text-secondary); margin: 0; line-height: 1.65; }
form { display: grid; gap: 8px; margin: 12px 0 22px; }
label { font-weight: 500; margin-top: 10px; }
form :deep(.n-input__prefix) { margin-right: 9px; color: var(--muri-text-tertiary); }
form :deep(.n-button) { margin-top: 12px; height: 44px; }
form :deep(.n-button__content) { gap: 8px; }
aside { display: flex; align-items: flex-start; gap: 10px; padding-top: 18px; border-top: 1px solid var(--muri-border); }
aside svg { flex: none; color: var(--muri-primary); margin-top: 2px; }
aside p, small { font-size: 13px; }
@media (max-height: 650px) {
  .personal { padding-block: 12px; gap: 8px; }
  section { padding-block: 18px; }
  header img { width: 34px; height: 34px; }
  h1 { margin: 12px 0 4px; font-size: 23px; }
  form { gap: 5px; margin: 4px 0 12px; }
  label { margin-top: 6px; }
  aside { padding-top: 12px; }
}
</style>
