<template>
  <div class="mode-switch">
    <div class="ms-head">
      <span class="ms-title">运行模式</span>
      <span class="ms-current">当前：{{ modeLabel }}</span>
    </div>
    <div class="ms-desc">切换后需重新选择「本地单机」或「连接服务器」，并重启应用</div>
    <button class="ms-btn" :disabled="busy" @click="switchMode">
      {{ busy ? '处理中…' : '切换运行模式' }}
    </button>
    <div v-if="mode === 'online'" class="ms-server">服务器：{{ server }}</div>
  </div>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import { loadConfig, getMode, getServerUrl, setMode } from './config'

const mode = ref('')
const server = ref('')
const busy = ref(false)
const modeLabel = computed(() => (mode.value === 'online' ? '连接服务器' : '本地单机'))

onMounted(async () => {
  await loadConfig()
  mode.value = getMode()
  server.value = getServerUrl()
})

async function switchMode() {
  if (busy.value) return
  const ok = window.confirm(
    '切换后需要重新选择本地单机或连接服务器。切换到在线将退出当前登录；请确保数据已保存。是否继续？'
  )
  if (!ok) return
  busy.value = true
  try {
    // 清空模式标记 + 会话，重载后回到模式选择界面。
    await setMode('')
    localStorage.removeItem('ap_token')
    localStorage.removeItem('ap_user')
    location.reload()
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.mode-switch {
  margin: 16px 0;
  padding: 16px;
  border: 1px solid #e8e8e8;
  border-radius: 12px;
  background: #fafafa;
}
.ms-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ms-title {
  font-size: 14px;
  font-weight: 500;
  color: #1a1a1a;
}
.ms-current {
  font-size: 12px;
  color: #4a90d9;
}
.ms-desc {
  font-size: 12px;
  color: #8c8c8c;
  line-height: 1.5;
  margin: 8px 0 12px;
}
.ms-btn {
  padding: 8px 16px;
  font-size: 13px;
  color: #4a90d9;
  background: #fff;
  border: 1px solid #4a90d9;
  border-radius: 8px;
  cursor: pointer;
}
.ms-server {
  font-size: 12px;
  color: #8c8c8c;
  margin-top: 10px;
}
</style>
