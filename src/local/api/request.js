// 兼容组件里直接 import request from '@/api/request' 的附件上传/删除调用。
// 业务 API 不经过这里（各自调用本地 endpoints），本模块只处理 /uploads/*。
import { uploadForTenant, deleteForTenant } from './uploads'
import { fail } from './helpers'

function tenantIdOf(url) {
  const m = /^\/uploads\/tenants\/(\d+)/.exec(String(url || ''))
  return m ? m[1] : null
}

const request = {
  async get(url) {
    throw fail(`本地单机模式不支持 GET ${url}`)
  },
  async post(url, data) {
    const id = tenantIdOf(url)
    if (id && /^\/uploads\/tenants\/\d+$/.test(String(url))) return uploadForTenant(id, data)
    throw fail(`本地单机模式不支持 POST ${url}`)
  },
  async put(url) {
    throw fail(`本地单机模式不支持 PUT ${url}`)
  },
  async delete(url) {
    const id = tenantIdOf(url)
    if (!id) throw fail(`本地单机模式不支持 DELETE ${url}`)
    const m = /^\/uploads\/tenants\/\d+\/([^?]+)(?:\?index=(\d+))?$/.exec(String(url))
    if (!m) throw fail(`无法解析附件地址：${url}`)
    return deleteForTenant(id, m[1], m[2])
  }
}

export default request
