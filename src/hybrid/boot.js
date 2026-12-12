// 混合模式启动前置流程：APK 构建下 @/local-boot 指向本模块。
// 根据 Capacitor Preferences 里保存的运行模式（本地单机 / 连接服务器）分派：
//   - local  ：委托 src/local/boot.js 走 PIN / 生物识别解锁本地加密库；
//   - online ：跳过本地解锁，注入服务器地址，交给路由守卫引导登录；
//   - 未选择 ：用独立 Vue 应用显示模式选择界面，选完写入 Preferences 并重载。
import { createApp } from 'vue'
import ModeSelectApp from './ModeSelectApp.vue'
import { loadConfig, getMode, getServerUrl, setMode, setServerUrl } from './config'

async function configureOnline() {
  // 在线模式：把 HTTP 请求与受保护附件的地址前缀指向所选服务器。
  // 走标准 XHR/fetch（WebView 网络栈），跨域由 CT105 nginx 的 CORS 响应头放行；
  // 已关闭 CapacitorHttp（enabled=false），避免原生桥接在切页高并发下回调丢失导致请求永久挂起。
  const { setApiBaseUrl: setReqBase } = await import('../api/request.js')
  const { setApiBaseUrl: setImgBase } = await import('../utils/authImage.js')
  const base = getServerUrl()
  setReqBase(base)
  setImgBase(base)
  // 清掉本地单机模式遗留的假 token（local-unlocked），避免在线态被误判为已登录。
  if (localStorage.getItem('ap_token') === 'local-unlocked') {
    localStorage.removeItem('ap_token')
    localStorage.removeItem('ap_user')
  }
}

export async function prepareLocal() {
  await loadConfig()
  const mode = getMode()

  if (mode === 'online') {
    await configureOnline()
    return
  }

  if (mode === 'local') {
    const localBoot = await import('../local/boot.js')
    await localBoot.prepareLocal()
    return
  }

  // 首次启动：选择运行模式。
  return new Promise((resolve) => {
    const holder = createApp(ModeSelectApp, {
      defaultServer: getServerUrl(),
      onDone: async (chosen, server) => {
        try {
          if (chosen === 'online') await setServerUrl(server)
          await setMode(chosen)
        } finally {
          holder.unmount()
          // 重载让所有模块以新模式重新初始化（代理读取的是同步缓存）。
          location.reload()
        }
        resolve()
      }
    })
    holder.mount('#app')
  })
}
