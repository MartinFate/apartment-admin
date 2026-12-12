// 在线请求稳健性策略的离线单测：纯逻辑，无需 Capacitor / 网络。
import { test as t, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import {
  WEB_TIMEOUT, ONLINE_TIMEOUT, MAX_RETRY, RETRY_DELAY_MS, TOAST_DEDUPE_MS,
  isRetryable, shouldToast
} from '../../src/api/requestPolicy.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ok = (name, cond) => t(name, () => assert.equal(!!cond, true))
const reqJs = readFileSync(path.join(root, 'src/api/request.js'), 'utf8')

describe('在线请求策略 - 常量', () => {
  ok('Web 超时保持历史值 10000ms', WEB_TIMEOUT === 10000)
  ok('在线超时放宽到 30000ms', ONLINE_TIMEOUT === 30000 && ONLINE_TIMEOUT > WEB_TIMEOUT)
  ok('最多重试一次', MAX_RETRY === 1)
  ok('重试有短暂延迟', RETRY_DELAY_MS >= 200 && RETRY_DELAY_MS <= 1000)
  ok('toast 去重窗口 2~3 秒', TOAST_DEDUPE_MS >= 2000 && TOAST_DEDUPE_MS <= 3000)
})

describe('isRetryable - 哪些失败值得重试', () => {
  t('GET 超时（无 HTTP 响应）应重试', () => {
    assert.equal(isRetryable({ message: 'timeout of 10000ms exceeded' }, 0, { method: 'get', url: '/rooms' }), true)
  })
  t('GET 网络错误应重试', () => {
    assert.equal(isRetryable({ message: 'Network Error' }, 0, { method: 'get', url: '/rooms' }), true)
  })
  t('HEAD 请求应重试', () => {
    assert.equal(isRetryable({}, 0, { method: 'head', url: '/x' }), true)
  })
  t('登录 POST 瞬时网络错误应重试（覆盖首次登录抖动）', () => {
    assert.equal(isRetryable({ message: 'Network Error' }, 0, { method: 'post', url: '/auth/login' }), true)
  })
  t('有 HTTP 响应（含 5xx）不重试', () => {
    assert.equal(isRetryable({ response: { status: 500 } }, 0, { method: 'get', url: '/rooms' }), false)
  })
  t('已达重试上限不再重试（防请求风暴）', () => {
    assert.equal(isRetryable({}, MAX_RETRY, { method: 'get', url: '/rooms' }), false)
  })
  t('普通写请求 POST 超时不重试（避免重复写）', () => {
    assert.equal(isRetryable({ message: 'timeout' }, 0, { method: 'post', url: '/payments' }), false)
  })
  t('PUT/DELETE 不重试', () => {
    assert.equal(isRetryable({}, 0, { method: 'put', url: '/rooms/1' }), false)
    assert.equal(isRetryable({}, 0, { method: 'delete', url: '/payments/1' }), false)
  })
  t('config 缺失不重试', () => {
    assert.equal(isRetryable({}, 0, null), false)
  })
})

describe('shouldToast - 错误提示去重', () => {
  t('Web 模式永远提示（行为不变）', () => {
    const last = { message: 'X', at: 1000 }
    const r = shouldToast('X', 1100, last, false)
    assert.equal(r.show, true)
  })
  t('在线模式：窗口内相同文案被抑制', () => {
    const last = { message: 'timeout of 30000ms exceeded', at: 10000 }
    const r = shouldToast('timeout of 30000ms exceeded', 10000 + TOAST_DEDUPE_MS - 1, last, true)
    assert.equal(r.show, false)
    assert.equal(r.last, last)
  })
  t('在线模式：窗口后相同文案恢复提示', () => {
    const last = { message: 'X', at: 10000 }
    const r = shouldToast('X', 10000 + TOAST_DEDUPE_MS, last, true)
    assert.equal(r.show, true)
    assert.deepEqual(r.last, { message: 'X', at: 10000 + TOAST_DEDUPE_MS })
  })
  t('在线模式：不同文案立即提示', () => {
    const last = { message: 'A', at: 10000 }
    const r = shouldToast('B', 10001, last, true)
    assert.equal(r.show, true)
  })
})

describe('request.js 接线校验（静态）', () => {
  ok('setApiBaseUrl 按在线模式切换超时',
    /setApiBaseUrl[\s\S]{0,220}onlineMode[\s\S]{0,220}request\.defaults\.timeout/.test(reqJs))
  ok('响应拦截器在在线模式调用重试判定',
    /onlineMode\s*&&\s*isRetryable\(/.test(reqJs))
  ok('重试次数写回 config 防止无限重试',
    /config\.__retryCount\s*=\s*\(config\.__retryCount\s*\|\|\s*0\)\s*\+\s*1/.test(reqJs))
  ok('错误提示经过去重门控', /shouldToast\(msg/.test(reqJs))
  ok('401 分支仍保留 token 清理与跳转',
    /status === 401[\s\S]{0,300}localStorage\.removeItem\('ap_token'\)/.test(reqJs))
  ok('在线模式 GET 请求禁用 WebView 条件缓存（防 304 空数据）',
    /onlineMode[\s\S]{0,260}Cache-Control[\s\S]{0,80}no-cache[\s\S]{0,200}_nc:\s*Date\.now\(\)/.test(reqJs))
})
