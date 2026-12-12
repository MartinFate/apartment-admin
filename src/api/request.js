import axios from 'axios'
import { message } from 'ant-design-vue'
import { clearImageCache } from '@/utils/authImage'

// 统一请求封装：所有 api 模块均通过本实例访问 /api 真实后端。
// 自动附带 JWT，并统一处理 401 与错误提示。
const BASE_URL = '/api'

const request = axios.create({
  baseURL: BASE_URL,
  timeout: 10000
})

// 混合模式（APK 在线模式）：由启动钩子注入 CT105 服务器绝对地址。
// Web 版不调用此函数，baseURL 始终为 '/api'，行为完全不变。
export function setApiBaseUrl(serverBase) {
  request.defaults.baseURL = serverBase
    ? `${String(serverBase).replace(/\/+$/, '')}/api`
    : BASE_URL
}

request.interceptors.request.use((config) => {
  const token = localStorage.getItem('ap_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

request.interceptors.response.use(
  (res) => res.data,
  (err) => {
    if (err.response?.status === 401) {
      message.error('登录已过期，请重新登录')
      clearImageCache()
      localStorage.removeItem('ap_token')
      localStorage.removeItem('ap_user')
      location.href = '/login'
    } else {
      message.error(err.response?.data?.message || err.message || '请求失败')
    }
    return Promise.reject(err)
  }
)

export default request
