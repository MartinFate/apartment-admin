// 本地附件图片解析：与远程版同接口，返回可直接喂给 <img>/预览组件的地址。
import { Filesystem, Directory } from '@capacitor/filesystem'

const cache = new Map()

export function isProtectedImage(url) {
  return typeof url === 'string' && url.startsWith('/api/uploads/')
}

export function clearImageCache() {
  cache.clear()
}

function mimeOf(base64) {
  if (base64.startsWith('/9j/')) return 'image/jpeg'
  if (base64.startsWith('iVBOR')) return 'image/png'
  if (base64.startsWith('UklGR')) return 'image/webp'
  if (base64.startsWith('R0lGOD')) return 'image/gif'
  return 'image/jpeg'
}

export async function resolveImage(url) {
  if (!url) return ''
  if (!isProtectedImage(url)) return url
  if (cache.has(url)) return cache.get(url)
  const path = url.replace('/api/uploads/', '')
  try {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data })
    const result = `data:${mimeOf(data)};base64,${data}`
    cache.set(url, result)
    return result
  } catch {
    return ''
  }
}

export async function safeResolveImage(url) {
  try {
    return await resolveImage(url)
  } catch {
    return url || ''
  }
}

export function resolveImageList(urls = []) {
  return Promise.all(urls.map(safeResolveImage))
}
