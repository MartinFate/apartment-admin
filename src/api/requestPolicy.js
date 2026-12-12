// 在线请求稳健性策略（纯逻辑，无 UI / Capacitor / axios 依赖，便于离线单测）。
//
// 只在 APK 在线模式启用：在线模式由 hybrid/boot.js 调 setApiBaseUrl 注入服务器地址，
// 该函数会把 request.js 切到在线策略。Web 版永不调用，行为与历史版本完全一致。
//
// 背景（真机反馈）：
//  1) 首次登录偶发「网络错误」，再点一次成功 —— 网络瞬时抖动；
//  2) 快速切换菜单时无 keep-alive，每次 mount 并发 2~4 个请求，多个失败连续弹窗。
//
// 对策：在线模式放宽超时 + 对幂等读/登录自动重试一次 + 错误 toast 去重。
// 注：请求卡死（Promise 永不返回）的根因是 CapacitorHttp 原生桥接回调丢失，
// 已通过 capacitor.config.json 关闭 CapacitorHttp、改走标准 XHR + CT105 nginx CORS 根治；
// 本策略仅处理普通网络抖动，不负责解决桥接卡死。

export const WEB_TIMEOUT = 10000   // Web 版历史值，保持不变
export const ONLINE_TIMEOUT = 30000 // 在线模式：局域网+WebView 标准请求，放宽到 30s
export const MAX_RETRY = 1          // 最多重试一次，避免请求风暴
export const RETRY_DELAY_MS = 400   // 重试前短暂等待，给原生层/服务器喘息
export const TOAST_DEDUPE_MS = 2500 // 相同错误在该窗口内只提示一次

/**
 * 判断一个失败的请求是否值得自动重试。
 * @param {object} err   axios 错误对象
 * @param {number} retryCount 已重试次数（从 config 上取）
 * @param {object} config axios 请求配置
 * @returns {boolean}
 */
export function isRetryable(err, retryCount, config) {
  if (!config) return false
  if (Number(retryCount || 0) >= MAX_RETRY) return false
  // 有 HTTP 响应说明请求已到达服务端并被处理（4xx/5xx），重试无意义且可能重复写
  if (err && err.response) return false

  const method = String(config.method || 'get').toLowerCase()
  const url = String(config.url || '')
  // 只读请求（GET/HEAD）重试安全；登录 POST 也安全（无数据副作用），且正好覆盖首次登录抖动
  const safe = method === 'get' || method === 'head' || /\/auth\/login\b/i.test(url)
  return safe
}

/**
 * 错误 toast 去重。Web 模式（online=false）永远提示，行为不变。
 * @param {string} message 错误文案
 * @param {number} now 当前时间戳（ms）
 * @param {{message:string, at:number}|null} last 上一次提示状态
 * @param {boolean} online 是否在线模式
 * @returns {{show:boolean, last:{message:string, at:number}}}
 */
export function shouldToast(message, now, last, online) {
  if (!online) return { show: true, last: { message, at: now } }
  if (last && last.message === message && now - last.at < TOAST_DEDUPE_MS) {
    return { show: false, last }
  }
  return { show: true, last: { message, at: now } }
}
