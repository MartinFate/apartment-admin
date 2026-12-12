// 启动前置流程：用独立 Vue 应用占住 #app 完成解锁，解锁成功后再挂主应用。
// 主应用所有 api 调用都发生在解锁之后；token 仅为让路由守卫放行的本地哨兵值。
import { createApp } from 'vue'
import UnlockApp from './UnlockApp.vue'
import { isInitialized, isNoPinMode, readDbKey, getPref, PREF } from './crypto'
import { openDb } from './db'

async function setSessionUser() {
  localStorage.setItem('ap_token', 'local-unlocked')
  localStorage.setItem(
    'ap_user',
    JSON.stringify({
      id: 1,
      username: 'local',
      name: (await getPref(PREF.ownerName)) || '本机用户',
      role: 'admin',
      storeId: 1
    })
  )
}

export async function prepareLocal() {
  const initialized = await isInitialized()

  // 免 PIN 模式：直接从 Keystore 读硬件密钥打开库，跳过解锁界面。
  // 密钥仅在设备解锁后可由系统 Keystore 取出，安全性等同设备锁屏。
  const noPinMode = await isNoPinMode()
  if (initialized && noPinMode) {
    const key = await readDbKey()
    if (key) {
      try {
        await openDb(key)
        await setSessionUser()
        return
      } catch {
        // 密钥失效或库损坏：不能回退到 PIN 界面（免 PIN 用户从没设过 PIN），
        // 标记为 resetMode，让解锁界面提供「重建账本」自救入口。
      }
    }
  }

  return new Promise((resolve) => {
    const holder = createApp(UnlockApp, {
      initialized,
      // 免 PIN 模式但自动解锁失败时initialized 为 true 却没有 PIN，必须允许重建。
      resetMode: !!(initialized && noPinMode),
      onDone: async () => {
        await setSessionUser()
        holder.unmount()
        resolve()
      }
    })
    holder.mount('#app')
  })
}
