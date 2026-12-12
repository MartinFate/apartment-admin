<template>
  <div class="mode-wrap">
    <div class="mode-card">
      <div class="mode-brand">公寓账本</div>
      <p class="mode-sub">选择运行方式</p>

      <button class="mode-option" :disabled="busy" @click="choose('local')">
        <span class="opt-icon">◎</span>
        <span class="opt-body">
          <span class="opt-title">本地单机</span>
          <span class="opt-desc">数据仅存本机，免联网 · PIN / 生物识别解锁</span>
        </span>
        <span class="opt-arrow">›</span>
      </button>

      <button class="mode-option online" :disabled="busy" @click="choose('online')">
        <span class="opt-icon">◈</span>
        <span class="opt-body">
          <span class="opt-title">连接服务器</span>
          <span class="opt-desc">使用 CT105 后台数据 · 账号密码登录</span>
        </span>
        <span class="opt-arrow">›</span>
      </button>

      <div v-if="showServer" class="server-box">
        <label class="server-label">服务器地址</label>
        <input v-model="server" class="server-input" type="text" inputmode="url" placeholder="http://192.168.69.105" />
        <p class="server-hint">手机需与服务器在同一局域网 WiFi 下</p>
        <button class="mode-go" :disabled="busy" @click="choose('online')">{{ busy ? '正在进入…' : '连接并继续' }}</button>
        <button class="mode-back" :disabled="busy" @click="showServer = false">返回</button>
      </div>

      <p class="mode-foot">首次选择后可在「系统设置」中随时切换</p>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'

const props = defineProps({
  defaultServer: { type: String, default: 'http://192.168.69.105' },
  onDone: { type: Function, required: true }
})

const busy = ref(false)
const showServer = ref(false)
const server = ref(props.defaultServer)

function choose(mode) {
  if (busy.value) return
  if (mode === 'online' && !showServer.value) {
    showServer.value = true
    return
  }
  busy.value = true
  props.onDone(mode, server.value)
}
</script>

<style scoped>
.mode-wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f5f6f8;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
.mode-card {
  width: 100%;
  max-width: 400px;
  background: #fff;
  border-radius: 16px;
  padding: 32px 24px 24px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.06);
}
.mode-brand {
  font-size: 22px;
  font-weight: 600;
  color: #1a1a1a;
  text-align: center;
}
.mode-sub {
  font-size: 13px;
  color: #8c8c8c;
  text-align: center;
  margin: 6px 0 24px;
}
.mode-option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  margin-bottom: 14px;
  background: #fafafa;
  border: 1px solid #e8e8e8;
  border-radius: 12px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s, background 0.15s;
}
.mode-option.online {
  background: #f0f7ff;
  border-color: #cfe3ff;
}
.mode-option:active {
  background: #eef0f3;
}
.opt-icon {
  font-size: 24px;
  color: #4a90d9;
  line-height: 1;
}
.opt-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.opt-title {
  font-size: 15px;
  font-weight: 500;
  color: #1a1a1a;
}
.opt-desc {
  font-size: 12px;
  color: #8c8c8c;
  line-height: 1.4;
}
.opt-arrow {
  font-size: 22px;
  color: #bfbfbf;
}
.server-box {
  margin-top: 4px;
  padding: 16px;
  background: #f0f7ff;
  border: 1px solid #cfe3ff;
  border-radius: 12px;
}
.server-label {
  display: block;
  font-size: 13px;
  color: #4a4a4a;
  margin-bottom: 8px;
}
.server-input {
  width: 100%;
  box-sizing: border-box;
  padding: 11px 12px;
  font-size: 14px;
  border: 1px solid #d9d9d9;
  border-radius: 8px;
  outline: none;
}
.server-input:focus {
  border-color: #4a90d9;
}
.server-hint {
  font-size: 12px;
  color: #8c8c8c;
  margin: 8px 0 14px;
}
.mode-go {
  width: 100%;
  padding: 12px;
  font-size: 15px;
  color: #fff;
  background: #4a90d9;
  border: none;
  border-radius: 8px;
  cursor: pointer;
}
.mode-back {
  width: 100%;
  padding: 10px;
  margin-top: 8px;
  font-size: 13px;
  color: #8c8c8c;
  background: transparent;
  border: none;
  cursor: pointer;
}
.mode-foot {
  font-size: 12px;
  color: #bfbfbf;
  text-align: center;
  margin: 20px 0 0;
}
</style>
