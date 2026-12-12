<template>
  <div class="lock-wrap">
    <div class="lock-card">
      <div class="lock-icon">A</div>
      <h1 class="lock-title">公寓账本</h1>
      <p class="lock-sub">{{ resetMode ? '本地单机 · 需要重建账本' : (initialized ? '本地单机 · 输入 PIN 解锁' : '本地单机 · 首次使用请设置 PIN') }}</p>

      <template v-if="!initialized">
        <label class="lock-label">本机使用者</label>
        <input v-model="ownerName" class="lock-input" type="text" placeholder="例如：我的手机" maxlength="20" />

        <label class="lock-check fast">
          <input v-model="noPin" type="checkbox" /> 免 PIN 自动解锁（推荐自用）
        </label>
        <p v-if="noPin" class="lock-hint">用设备自带的硬件密钥保护数据，打开 APP 直接进，不用每次输 PIN。安全性等同于手机锁屏。</p>

        <template v-if="!noPin">
          <label class="lock-label">设置 PIN（至少 4 位）</label>
          <input v-model="pin" class="lock-input" type="password" inputmode="numeric" placeholder="请输入 PIN" maxlength="12" />

          <label class="lock-label">再次确认 PIN</label>
          <input v-model="pin2" class="lock-input" type="password" inputmode="numeric" placeholder="请再次输入 PIN" maxlength="12" @keyup.enter="setup" />

          <label v-if="bioAvailable" class="lock-check">
            <input v-model="enableBio" type="checkbox" /> 启用指纹 / 面部解锁
          </label>
        </template>

        <button class="lock-btn" :disabled="busy" @click="setup">{{ busy ? '正在初始化…' : '创建本地账本' }}</button>
      </template>

      <template v-else-if="resetMode">
        <p class="lock-hint warn">本地密钥失效或账本损坏，无法自动解锁。可重建账本（会清除本机数据后重新导入初始数据）。</p>
        <button class="lock-btn" :disabled="busy" @click="rebuild">{{ busy ? '重建中…' : '重新创建本地账本' }}</button>
      </template>

      <template v-else>
        <label class="lock-label">PIN</label>
        <input v-model="pin" class="lock-input" type="password" inputmode="numeric" placeholder="请输入 PIN" maxlength="12" @keyup.enter="unlock" />

        <button v-if="bioEnabled" class="lock-btn ghost" :disabled="busy" @click="unlockBio">
          使用指纹 / 面部解锁
        </button>
        <button class="lock-btn" :disabled="busy" @click="unlock">{{ busy ? '解锁中…' : '解锁账本' }}</button>
      </template>

      <p v-if="error" class="lock-error">{{ error }}</p>
      <p class="lock-tip">数据只保存在本机，不上传任何服务器；PIN 遗弃将无法恢复账本。</p>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import {
  PREF,
  createCredential,
  createHardwareCredential,
  setPref,
  clearCredentials,
  isInitialized,
  verifyPin,
  readDbKey,
  unlockWithBiometrics,
  biometricsAvailable,
  biometricsEnabled
} from './crypto'
import { openDb, resetDb } from './db'

const props = defineProps({
  initialized: { type: Boolean, default: false },
  resetMode: { type: Boolean, default: false },
  onDone: { type: Function, required: true }
})

const ownerName = ref('我的手机')
const pin = ref('')
const pin2 = ref('')
const noPin = ref(false)
const enableBio = ref(false)
const bioAvailable = ref(false)
const bioEnabled = ref(false)
const error = ref('')
const busy = ref(false)

onMounted(async () => {
  bioAvailable.value = await biometricsAvailable()
  bioEnabled.value = await biometricsEnabled()
})

async function finish(key) {
  await openDb(key)
  props.onDone()
}

async function setup() {
  error.value = ''
  const name = ownerName.value.trim()
  busy.value = true
  try {
    let key
    if (noPin.value) {
      // 免 PIN：随机硬件密钥只存 Keystore，不走 PIN 派生
      key = (await createHardwareCredential(name)).key
    } else {
      const value = pin.value.trim()
      if (value.length < 4) return (error.value = 'PIN 至少需要 4 位')
      if (value !== pin2.value.trim()) return (error.value = '两次输入的 PIN 不一致')
      key = (await createCredential(value, name)).key
      await setPref(PREF.bioEnabled, enableBio.value && bioAvailable.value ? '1' : '0')
    }
    // 先建库成功再置 initialized，避免建库失败却留下"已初始化"标记，
    // 导致下次启动误判为已解锁、回退到要求 PIN 的死路。
    await finish(key)
    await setPref(PREF.initialized, '1')
  } catch (e) {
    error.value = e?.message || '初始化失败，请重试'
  } finally {
    busy.value = false
  }
}

// 免 PIN 模式自动解锁失败后的自救：清凭据 + 删坏库 + 重启应用回到首次创建界面。
async function rebuild() {
  error.value = ''
  busy.value = true
  try {
    await clearCredentials()
    await resetDb()
    // 重启后 prepareLocal 读到 initialized=false，回到首次创建界面
    window.location.reload()
  } catch (e) {
    error.value = e?.message || '重建失败，请重试'
    busy.value = false
  }
}

async function unlock() {
  error.value = ''
  if (!pin.value) return (error.value = '请输入 PIN')
  busy.value = true
  try {
    await verifyPin(pin.value.trim())
    const key = await readDbKey()
    if (!key) throw new Error('本地密钥丢失，无法解锁')
    await finish(key)
  } catch (e) {
    error.value = e?.message || '解锁失败'
  } finally {
    busy.value = false
  }
}

async function unlockBio() {
  error.value = ''
  busy.value = true
  try {
    const key = await unlockWithBiometrics()
    await finish(key)
  } catch (e) {
    error.value = e?.message || '生物识别失败，请改用 PIN'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.lock-wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; }
.lock-card { width: 100%; max-width: 360px; border: 1px solid var(--border, #f0f0f0); border-radius: 12px; padding: 28px 22px; background: var(--card, #fff); }
.lock-icon { width: 40px; height: 40px; border-radius: 10px; background: #1677ff; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 500; margin: 0 auto 12px; }
.lock-title { font-size: 18px; font-weight: 500; text-align: center; margin: 0 0 4px; color: var(--foreground, #1f1f1f); }
.lock-sub { font-size: 13px; text-align: center; margin: 0 0 22px; color: var(--muted-foreground, #8c8c8c); }
.lock-label { display: block; font-size: 13px; margin: 14px 0 6px; color: var(--foreground, #1f1f1f); }
.lock-input { width: 100%; height: 40px; box-sizing: border-box; border: 1px solid var(--border, #d9d9d9); border-radius: 8px; padding: 0 12px; font-size: 14px; background: var(--background, #fff); color: var(--foreground, #1f1f1f); }
.lock-check { display: flex; align-items: center; gap: 6px; font-size: 13px; margin: 16px 0 0; color: var(--foreground, #1f1f1f); }
.lock-check.fast { margin-top: 18px; padding: 10px 12px; background: #f0f5ff; border-radius: 8px; }
.lock-hint { font-size: 12px; color: #595959; line-height: 1.6; margin: 8px 0 0; padding: 0 2px; }
.lock-hint.warn { color: #cf1322; background: #fff2f0; padding: 10px 12px; border-radius: 8px; margin: 4px 0 0; }
.lock-btn { width: 100%; height: 42px; margin-top: 20px; border: 0; border-radius: 8px; background: #1677ff; color: #fff; font-size: 15px; }
.lock-btn:disabled { opacity: 0.55; }
.lock-btn.ghost { background: transparent; border: 1px solid #1677ff; color: #1677ff; margin-top: 12px; }
.lock-error { font-size: 13px; color: #cf1322; margin: 14px 0 0; }
.lock-tip { font-size: 12px; color: var(--muted-foreground, #8c8c8c); line-height: 1.6; margin: 20px 0 0; }
</style>
