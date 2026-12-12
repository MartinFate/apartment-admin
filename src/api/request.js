import axios from 'axios'
import { message } from 'ant-design-vue'
import { clearImageCache } from '@/utils/authImage'
import {
  WEB_TIMEOUT, ONLINE_TIMEOUT, RETRY_DELAY_MS,
  isRetryable, shouldToast
} from './requestPolicy'

// 统一请求封装：所有 api 模块均通过本实例访问 /api 真实后端。
// 自动附带 JWT，并统一处理 401 与错误提示。
const BASE_URL = '/api'

const request = axios.create({
  baseURL: BASE_URL,
  timeout: WEB_TIMEOUT
})

// 是否 APK 在线模式。仅由 setApiBaseUrl(真实地址) 打开；Web 版永不调用，
// 因此超时/重试/去重策略对 Web 完全不生效，历史行为保持不变。
let onlineMode = false
let lastToastState = null

// 混合模式（APK 在线模式）：由启动钩子注入 CT105 服务器绝对地址。
// Web 版不调用此函数，baseURL 始终为 '/api'，行为完全不变。
export function setApiBaseUrl(serverBase) {
  onlineMode = !!serverBase
  request.defaults.baseURL = serverBase
    ? `${String(serverBase).replace(/\/+$/, '')}/api`
    : BASE_URL
  request.defaults.timeout = onlineMode ? ONLINE_TIMEOUT : WEB_TIMEOUT
}

request.interceptors.request.use((config) => {
  const token = localStorage.getItem('ap_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  // 在线模式：禁用 WebView 的 GET 条件缓存。Express 会给 GET 自动加 ETag，
  // WebView 第二次带 If-None-Match 时服务端回 304 空响应体，界面数据会全变 0。
  // 加 no-cache 头 + 时间戳参数（由 onlineMode 门控，Web 端不受影响）。
  if (onlineMode && String(config.method || 'get').toLowerCase() === 'get') {
    config.headers['Cache-Control'] = 'no-cache'
    config.headers['Pragma'] = 'no-cache'
    config.params = { ...(config.params || {}), _nc: Date.now() }
  }
  return config
})

request.interceptors.response.use(
  (res) => res.data,
  async (err) => {
    const config = err.config

    // 在线模式：网络中断 / 超时且是幂等请求时，自动重试一次，抹平原生层冷启动抖动。
    // 401 已有响应，不重试；写操作不重试，避免重复提交。
    if (onlineMode && isRetryable(err, config?.__retryCount, config)) {
      config.__retryCount = (config.__retryCount || 0) + 1
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      return request(config)
    }

    let msg
    if (err.response?.status === 401) {
      msg = '登录已过期，请重新登录'
    } else {
      msg = err.response?.data?.message || err.message || '请求失败'
    }
    // 在线模式：相同错误在短时间内只提示一次，避免切换菜单时连续弹窗。
    const decision = shouldToast(msg, Date.now(), lastToastState, onlineMode)
    lastToastState = decision.last
    if (decision.show) message.error(msg)

    if (err.response?.status === 401) {
      clearImageCache()
      localStorage.removeItem('ap_token')
      localStorage.removeItem('ap_user')
      location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export default request
