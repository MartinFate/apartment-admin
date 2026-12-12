// 混合模式统一 API 出口：视图层 import 的 '@/api' 在 APK 混合构建下指向本模块。
// 每个 API 对象是一个轻量代理，按当前运行模式把方法调用转发到
// 本地 SQLite 适配器（src/local/api）或在线 HTTP 适配器（src/api）。
// 这样业务视图零改动，切换模式只改 Preferences，无需两套构建产物。
import * as onlineApi from '../../api/index.js'
import * as localApi from '../../local/api/index.js'
import { getMode } from '../config'

function pick(name) {
  return new Proxy({}, {
    get(_target, method) {
      if (typeof method !== 'string') return undefined
      const impl = getMode() === 'online' ? onlineApi[name] : localApi[name]
      const fn = impl && impl[method]
      if (typeof fn !== 'function') return undefined
      return (...args) => fn.apply(impl, args)
    }
  })
}

export const authApi = pick('authApi')
export const userApi = pick('userApi')
export const storeApi = pick('storeApi')
export const roomApi = pick('roomApi')
export const tenantApi = pick('tenantApi')
export const paymentApi = pick('paymentApi')
export const reminderApi = pick('reminderApi')
export const dashboardApi = pick('dashboardApi')
export const auditApi = pick('auditApi')

// backupApi 仅本地模式存在（在线数据由服务器保管，无需本地备份导出）。
export const backupApi = new Proxy({}, {
  get(_target, method) {
    if (typeof method !== 'string') return undefined
    const impl = localApi.backupApi
    const fn = impl && impl[method]
    if (typeof fn !== 'function') return undefined
    return (...args) => fn.apply(impl, args)
  }
})
