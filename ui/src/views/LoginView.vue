<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { NAlert, NButton, NForm, NFormItem, NInput, type InputInst } from 'naive-ui'
import { useRoute, useRouter } from 'vue-router'
import { LockKeyhole, Mail } from '@lucide/vue'
import { branding } from '@/branding'
import { currentRuntimeCapabilities, gateway } from '@/services/gateway'
import InvitationRegistration from '@/components/InvitationRegistration.vue'
import { hasLabRegistryAccess } from '@/services/projectContext'

const route = useRoute()
const router = useRouter()
const email = ref('')
const password = ref('')
const emailInput = ref<InputInst>()
const passwordInput = ref<InputInst>()
const loading = ref(false)
const error = ref('')
const registering = ref(false)
const registered = ref(false)
const canRegister = computed(() => currentRuntimeCapabilities.value.invitationRegistration && gateway.registerInvited)

function showRegistration() {
  if (loading.value || !canRegister.value) return
  error.value = ''
  password.value = ''
  registered.value = false
  registering.value = true
}

async function finishRegistration(address: string) {
  registering.value = false
  email.value = address
  registered.value = true
  await nextTick()
  passwordInput.value?.focus()
}

const redirect = computed(() => {
  const value = route.query.redirect
  return typeof value === 'string'
    && value.startsWith('/')
    && !value.startsWith('//')
    && !value.startsWith('/login')
    ? value
    : '/cages'
})

async function submit() {
  if (!gateway.login || loading.value) return
  registered.value = false
  const normalizedEmail = email.value.trim()
  if (!normalizedEmail || !password.value) {
    error.value = normalizedEmail ? '请输入密码' : '请输入实验室账号的邮箱'
    const missingInput = normalizedEmail ? passwordInput : emailInput
    missingInput.value?.focus()
    return
  }
  loading.value = true
  error.value = ''
  try {
    const session = await gateway.login({ email: normalizedEmail, password: password.value })
    const target = redirect.value === '/cages' && !hasLabRegistryAccess(session)
      ? '/animals'
      : redirect.value
    await router.replace(session.user.mustChangePassword
      ? { name: 'change-password', query: { redirect: target } }
      : target)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '登录失败，请重试'
  } finally {
    password.value = ''
    loading.value = false
  }
}
</script>

<template>
  <main class="login-page">
    <section class="login-card" aria-labelledby="login-title">
      <div class="identity">
      <div class="brand-block">
        <img :src="branding.logoMarkPath" alt="" />
        <div><strong>{{ branding.productName }}</strong><span>共享实验室</span></div>
      </div>
        <svg class="identity-art" viewBox="0 0 400 290" fill="none" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="fur" x1="158" y1="70" x2="239" y2="224" gradientUnits="userSpaceOnUse">
              <stop stop-color="#ffffff"/><stop offset="1" stop-color="#d4e8fa"/>
            </linearGradient>
          </defs>
          <g stroke="#99badb" stroke-width="1.1">
            <circle cx="205" cy="141" r="124" stroke-dasharray="2 6"/>
            <circle cx="205" cy="141" r="105" opacity=".56"/>
            <path d="M60 141H350M205 3V280" stroke-dasharray="3 5" opacity=".6"/>
            <path d="M55 70V55H70M328 55H343V70M55 217V232H70M328 232H343V217"/>
          </g>
          <ellipse cx="213" cy="216" rx="121" ry="10" fill="#1968a6" opacity=".09"/>
          <g stroke="#1d568b" stroke-width="3.1" stroke-linejoin="round" stroke-linecap="round">
            <path class="tail" d="M121 177C82 162 47 179 52 205C57 230 14 227 14 201"
              stroke="#4281b7" stroke-width="4" pathLength="1"/>
            <path d="M247 125C240 91 258 79 275 90C290 100 283 126 275 138Z" fill="#cadff0"/>
            <path d="M113 190C91 144 131 98 186 102C212 104 224 113 239 120C262 111 283 123 302 145L328 165C339 178 310 188 278 189L265 205L279 211C281 217 263 216 251 215L240 202C214 209 184 208 151 203L174 212C179 218 143 217 130 214C121 211 116 201 113 190Z"
              fill="url(#fur)"/>
            <path d="M246 145C228 160 199 137 205 111C214 83 249 91 255 120" fill="#f6fbff"/>
            <path d="M241 132C229 143 215 126 219 114C223 103 239 109 242 120" fill="#b4dce5" stroke="#6aa6bb" stroke-width="2.1"/>
            <path d="M150 201C202 192 186 129 148 146" stroke="#78a0c0" stroke-width="2.1"/>
            <path d="M298 175Q306 181 315 175M283 183L295 193H306" stroke-width="2.2"/>
            <circle cx="281" cy="150" r="6" fill="#163d67"/>
            <circle cx="283" cy="148" r="1.9" fill="white" stroke="none"/>
            <ellipse cx="329" cy="167" rx="5" ry="4" fill="#235780"/>
            <path d="M308 169L353 151M310 172L361 171M309 175L350 189" stroke="#6493b3" stroke-width="1.6"/>
          </g>
          <g class="landmarks" stroke="#009ca6" stroke-width="2.5" fill="#f5ffff">
            <path d="M91 95L108 113M299 61L280 80M267 249L252 224" stroke-dasharray="2 4"/>
            <circle cx="91" cy="95" r="6"/><circle cx="299" cy="61" r="6"/><circle cx="267" cy="249" r="6"/>
          </g>
        </svg>
        <div class="identity-copy">
          <h2>动物研究工作台</h2>
          <p>按时间查看每只动物的登记、繁育和实验记录。</p>
        </div>
      </div>
      <InvitationRegistration v-if="registering && canRegister" class="login-form registering"
        :initial-email="email" @cancel="registering = false" @registered="finishRegistration" />
      <div v-else class="login-form">
        <div class="heading">
          <h1 id="login-title">登录实验室</h1>
          <p v-if="registered" role="status" class="registered">注册成功。请用刚设置的密码登录。</p>
          <p v-else>使用个人账号查看你有权限访问的项目。</p>
        </div>
      <n-form label-placement="top" size="large" :disabled="loading" @submit.prevent="submit">
          <n-form-item label="邮箱">
            <n-input ref="emailInput" v-model:value="email" type="text" :input-props="{ autocomplete: 'username', name: 'email', inputmode: 'email', 'aria-label': '邮箱', autocapitalize: 'none', spellcheck: false, enterkeyhint: 'next' }" autofocus placeholder="name@example.org">
              <template #prefix><Mail :size="16" /></template>
            </n-input>
          </n-form-item>
          <n-form-item label="密码">
            <n-input ref="passwordInput" v-model:value="password" type="password" :input-props="{ autocomplete: 'current-password', name: 'password', 'aria-label': '密码', enterkeyhint: 'go' }" show-password-on="click" placeholder="输入密码">
              <template #prefix><LockKeyhole :size="16" /></template>
            </n-input>
          </n-form-item>
        <n-alert v-if="error" type="error" :bordered="false" class="login-error" role="alert">{{ error }}</n-alert>
        <n-button type="primary" size="large" attr-type="submit" block :loading="loading">登录</n-button>
      </n-form>
        <button v-if="canRegister" type="button" class="register-link" :disabled="loading" @click="showRegistration">收到邀请码？受邀注册</button>
        <p class="security-note">{{ canRegister ? '需要邀请或忘记密码？' : '没有账号或忘记密码？' }}请联系实验室管理员。</p>
      </div>
    </section>
  </main>
</template>

<style scoped>
.login-page {
  display:grid; min-height:100vh; min-height:100dvh; place-items:center;
  padding:clamp(20px, 5vw, 72px); background:#f3f6fa;
}
.login-card {
  display:grid; grid-template-columns: 47% minmax(0, 1fr); width:min(944px,100%);
  background:var(--muri-surface); border:1px solid #dce4ee; border-radius:24px;
  box-shadow:0 18px 64px #17406e0d, 0 2px 8px #17406e05; overflow:hidden;
}
.identity {
  position:relative; isolation:isolate; display:flex; flex-direction:column; justify-content:space-between;
  gap:26px; padding:36px 42px 44px; background:linear-gradient(155deg,#f0f7ff 16%,#dfedfa 68%,#e0f3f2);
}
.identity::before {
  content:''; position:absolute; z-index:-1; inset:0; opacity:.45;
  background-image:linear-gradient(#6a98c727 1px, transparent 1px),linear-gradient(90deg,#6a98c727 1px,transparent 1px);
  background-size:28px 28px; mask-image:linear-gradient(transparent,black 30%,black 65%,transparent);
}
.brand-block { display:flex; align-items:center; gap:10px; }
.brand-block img { width:46px; height:46px; object-fit:contain; }
.brand-block div { display:flex; flex-direction:column; }
.brand-block strong { font-size:22px; letter-spacing:-.035em; line-height:1.2; }
.brand-block span { color:var(--muri-text-secondary); font-size:12px; margin-top:3px; }
.identity-art { align-self:center; width:110%; max-width:410px; }
.identity-copy h2 { margin:0 0 8px; font-size:23px; line-height:1.4; color:#143758; }
.identity-copy p { margin:0; max-width:23em; line-height:1.8; color:#385975; }
.login-form { padding:54px clamp(36px,5vw,72px); align-self:center; min-width:0; }
.heading { margin-bottom:30px; }
.heading h1 { margin:0 0 8px; line-height:1.4; font-size:26px; letter-spacing:-.025em; }
.heading p,.security-note { margin:0; color:var(--muri-text-secondary); line-height:1.65; }
.login-form :deep(.n-input__prefix) { color:var(--muri-text-tertiary); margin-right:10px; }
.login-form :deep(.n-input),.login-form :deep(.n-button) { --n-border-radius:9px !important; }
.login-form :deep(.n-button) { margin-top:5px; height:44px; font-weight:600; }
.login-error { margin:-2px 0 15px; }
.security-note { margin-top:18px; font-size:12px; }
.heading .registered { color:#16654c; }
.login-form.registering { padding-block:30px; }
.register-link { display:block; margin:12px auto 0; padding:9px 12px; color:var(--muri-primary); background:none; border:0; }
.register-link:hover { text-decoration:underline; text-underline-offset:4px; }
.register-link + .security-note { text-align:center; margin-top:8px; }
@media (prefers-reduced-motion:no-preference) {
  .login-card { animation:card-in 240ms cubic-bezier(.2,.8,.25,1) both; }
  .tail { stroke-dasharray:1; animation:trace 640ms 120ms ease-out both; }
  .landmarks { animation:mark-in 400ms 180ms ease-out both; }
}
@keyframes card-in { from { opacity:0; transform:translateY(6px); } }
@keyframes trace { from { stroke-dashoffset:1; } to { stroke-dashoffset:0; } }
@keyframes mark-in { from { opacity:0; } }
@media (max-width:840px) {
  .login-card { grid-template-columns:minmax(0,1fr); width:min(100%,450px); border-radius:20px; }
  .identity { padding:25px 30px; min-height:110px; justify-content:center; }
  .identity-art { position:absolute; width:158px; right:12px; top:0; }
  .identity-copy { display:none; }
  .login-form { padding:32px 30px 35px; }
  .heading { margin-bottom:22px; }
  .heading h1 { font-size:23px; }
}
@media (max-width:480px) {
  .login-page { padding:16px; }
  .identity { padding:20px; min-height:94px; }
  .identity-art { width:38%; top:50%; transform:translateY(-50%); }
  .brand-block img { width:39px; height:39px; }
  .brand-block strong { font-size:20px; }
  .login-form { padding:28px 22px; }
}
@media (max-height:540px) {
  .login-page { padding:12px; align-items:start; }
  .identity { padding-block:14px; min-height:0; }
  .identity-art { display:none; }
  .login-form { padding-block:22px; }
}
</style>
