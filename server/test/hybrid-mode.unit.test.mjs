// 混合模式（本地单机 / 连接服务器）静态回归测试。
// 这些模块依赖 Capacitor 原生 API，无法在 Node 直接 import，
// 故用源码断言守住关键契约：模式分派、别名隔离、服务器前缀、Web 零污染。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const config = read('src/hybrid/config.js')
const api = read('src/hybrid/api/index.js')
const boot = read('src/hybrid/boot.js')
const vite = read('vite.config.js')
const req = read('src/api/request.js')
const authImg = read('src/utils/authImage.js')
const hybridImg = read('src/hybrid/authImage.js')
const buildHybrid = read('scripts/build-hybrid.mjs')
const buildApk = read('scripts/build-apk.mjs')
const capCfg = read('capacitor.config.json')
const manifest = read('android/app/src/main/AndroidManifest.xml')
const modeSwitch = read('src/hybrid/ModeSwitch.vue')

function ok(name, cond) {
  test(name, () => assert.equal(cond, true))
}

// ---- 配置存储 ----
ok('模式存 Capacitor Preferences（key=ap_run_mode）', /KEY_MODE\s*=\s*'ap_run_mode'/.test(config) && /Preferences\.set/.test(config))
ok('服务器地址存 Preferences（key=ap_server_url）', /KEY_SERVER\s*=\s*'ap_server_url'/.test(config))
ok('默认服务器指向 CT105 内网地址', /DEFAULT_SERVER\s*=\s*'http:\/\/192\.168\.69\.105'/.test(config))
ok('模式为同步内存缓存（供运行时代理同步判定）', /let mode\s*=\s*''/.test(config) && /export function getMode\(\)/.test(config))

// ---- 运行时 API 分派 ----
ok('API 代理按 mode 在 online/local 之间分派', /getMode\(\)\s*===\s*'online'\s*\?\s*onlineApi\[name\]\s*:\s*localApi\[name\]/.test(api))
ok('代理覆盖全部 9 个业务 API', ['authApi', 'userApi', 'storeApi', 'roomApi', 'tenantApi', 'paymentApi', 'reminderApi', 'dashboardApi', 'auditApi'].every((n) => api.includes(`pick('${n}')`)))
ok('backupApi 仅走本地实现', /backupApi[\s\S]*localApi\.backupApi/.test(api))

// ---- 启动流程 ----
ok('在线模式注入服务器地址到请求层与图片层', /setReqBase\(base\)/.test(boot) && /setImgBase\(base\)/.test(boot))
ok('在线模式清除本地假 token（local-unlocked）', /local-unlocked[\s\S]*removeItem\('ap_token'\)/.test(boot))
ok('本地模式委托本地解锁', /import\('\.\.\/local\/boot\.js'\)[\s\S]*prepareLocal\(\)/.test(boot))
ok('首次启动显示模式选择界面并在选择后重载', /ModeSelectApp/.test(boot) && /location\.reload\(\)/.test(boot))

// ---- 服务器前缀注入 ----
ok('在线请求层支持运行时 baseURL 注入', /export function setApiBaseUrl/.test(req) && /request\.defaults\.baseURL/.test(req))
ok('图片层支持服务器前缀且拼 /api', /export function setApiBaseUrl/.test(authImg) && /apiBase\}\$\{url\}/.test(authImg))
ok('混合图片代理保持同步签名', /export function isProtectedImage/.test(hybridImg) && /export function clearImageCache/.test(hybridImg))

// ---- 别名隔离（Web 零污染的关键）----
ok('hybrid 构建把 @/api 指向混合代理', /\^@\\\/api\$[\s\S]{0,80}src\/hybrid\/api\/index\.js/.test(vite))
ok('hybrid 别名块包含 api/auth、authImage、local-boot、mode-switch', /\^@\\\/api\\\/auth\$/.test(vite) && /\^@\\\/utils\\\/authImage\$/.test(vite) && /\^@\\\/local-boot\$/.test(vite) && /\^@\\\/mode-switch\$/.test(vite))
ok('Web 版模式切换指向空组件', /ModeSwitchEmpty\.vue/.test(vite))

// ---- 构建链 ----
ok('混合构建设置 VITE_HYBRID=1', /VITE_HYBRID:\s*'1'/.test(buildHybrid))
ok('APK 构建调用混合前端构建', /build-hybrid\.mjs/.test(buildApk))
ok('CapacitorHttp 已关闭（避免原生桥接切页高并发回调丢失导致请求永久挂起）', /"CapacitorHttp"[\s\S]{0,80}"enabled":\s*false/.test(capCfg))
ok('启动注释说明跨域靠 nginx CORS', /nginx.*CORS|CORS.*nginx/.test(boot))
ok('安卓允许明文 HTTP（局域网 http://）', /usesCleartextTraffic="true"/.test(manifest))

// ---- 模式切换 UI ----
ok('设置页切换入口清空模式并重载', /setMode\(''\)/.test(modeSwitch) && /location\.reload\(\)/.test(modeSwitch))
ok('切换入口清会话避免串号', /removeItem\('ap_token'\)/.test(modeSwitch))
