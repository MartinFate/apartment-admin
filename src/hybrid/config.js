// 混合模式配置：本地单机 / 连接服务器。
// 模式与服务器地址存 Capacitor Preferences，并在内存中同步缓存，
// 供运行时 API 代理以同步方式判定（各 API 方法本身同步调用、返回 Promise）。
// 本模块只在 APK 混合构建下被引用；Web 版构建不会打包它。
import { Preferences } from '@capacitor/preferences'

const KEY_MODE = 'ap_run_mode'
const KEY_SERVER = 'ap_server_url'
export const DEFAULT_SERVER = 'http://192.168.69.105'

let mode = '' // '' 未选择 | 'local' | 'online'
let serverUrl = DEFAULT_SERVER

export function getMode() {
  return mode
}

export function getServerUrl() {
  return serverUrl
}

export function normalizeServerUrl(input) {
  let s = String(input || '').trim().replace(/\/+$/, '')
  if (!s) return DEFAULT_SERVER
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  return s
}

export async function loadConfig() {
  const [m, u] = await Promise.all([
    Preferences.get({ key: KEY_MODE }),
    Preferences.get({ key: KEY_SERVER })
  ])
  if (m.value === 'local' || m.value === 'online') mode = m.value
  if (u.value) serverUrl = normalizeServerUrl(u.value)
  return mode
}

export async function setMode(next) {
  mode = next
  await Preferences.set({ key: KEY_MODE, value: next })
}

export async function setServerUrl(url) {
  serverUrl = normalizeServerUrl(url)
  await Preferences.set({ key: KEY_SERVER, value: serverUrl })
  return serverUrl
}
