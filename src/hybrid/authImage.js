// 混合模式受保护附件出口：@/utils/authImage 在 APK 混合构建下指向本模块。
// 按运行模式把图片解析同步转发到本地文件系统适配器或在线 HTTP 适配器。
// 两个适配器接口一致且 getMode() 为同步内存缓存，故全部保持同步签名，
// 与调用方（登录/登出清缓存、列表懒加载图片）完全兼容。
import * as online from '../utils/authImage.js'
import * as local from '../local/authImage.js'
import { getMode } from './config'

function current() {
  return getMode() === 'online' ? online : local
}

export function isProtectedImage(url) {
  return current().isProtectedImage(url)
}

export function clearImageCache() {
  online.clearImageCache()
  local.clearImageCache()
}

export function setApiBaseUrl(base) {
  online.setApiBaseUrl(base)
}

export function resolveImage(url) {
  return current().resolveImage(url)
}

export function safeResolveImage(url) {
  return current().safeResolveImage(url)
}

export function resolveImageList(urls = []) {
  return current().resolveImageList(urls)
}
