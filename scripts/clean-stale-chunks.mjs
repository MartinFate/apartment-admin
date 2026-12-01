#!/usr/bin/env node
// 清理 Vite 构建产物里「不再被引用」的旧 chunk / 静态资源。
//
// 原理：以 dist/index.html 为根，解析其中 <script src> / <link href>，再递归扫描
// 每个可达 JS/CSS 里出现的 assets 文件名（Vite 生成的是裸文件名，如
// DashboardView-BETpm_Ic.js / DashboardView-FC0CWke6.css），得到可达文件集合。
// dist/assets 中不在集合里的文件即为孤儿，可安全删除。
//
// 用法（项目根目录执行）：
//   node scripts/clean-stale-chunks.mjs            # dry-run：只列出将删除的文件
//   node scripts/clean-stale-chunks.mjs --apply    # 实际删除
//   node scripts/clean-stale-chunks.mjs --dir /opt/apartment-admin/dist --apply
//
// 安全设计：
//  1. 默认 dry-run，不传 --apply 绝不删除任何文件；
//  2. 只处理 dist/assets 下的普通文件，不碰 index.html、不递归删目录；
//  3. 入口缺失 / 可达集合异常小（疑似解析失败）时直接中止，避免误删；
//  4. 删除前逐个打印文件名与大小，--apply 才 unlink。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

let distArg = null
let apply = false
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]
  if (arg === '--apply') apply = true
  else if (arg === '--dir' && argv[i + 1]) { distArg = argv[i + 1]; i += 1 }
  else if (arg.startsWith('--dir=')) distArg = arg.slice(6)
  else if (!arg.startsWith('-')) distArg = arg
}

const DIST = path.resolve(distArg || path.join(ROOT, 'dist'))
const ASSETS = path.join(DIST, 'assets')
const ENTRY = path.join(DIST, 'index.html')

function fail(msg) {
  console.error('错误：' + msg)
  process.exit(1)
}
if (!fs.existsSync(ENTRY)) fail(`找不到入口 ${ENTRY}，请确认 --dir 指向构建产物目录`)
if (!fs.existsSync(ASSETS)) fail(`找不到 assets 目录 ${ASSETS}`)

// 所有 assets 下的普通文件（不递归、不跟随子目录）
const allFiles = fs.readdirSync(ASSETS, { withFileTypes: true })
  .filter((d) => d.isFile())
  .map((d) => d.name)
const fileSet = new Set(allFiles)

// 从文本内容里抽出所有看起来像 Vite 产物的文件名：name-hash.ext
const REF_RE = /[A-Za-z0-9_.-]+\.(?:js|css|mjs|json|png|jpe?g|gif|svg|webp|woff2?|ttf|eot|ico|map)/g
function refsIn(text) {
  const out = new Set()
  for (const m of String(text).matchAll(REF_RE)) {
    const name = path.basename(m[0])
    if (fileSet.has(name)) out.add(name)
  }
  return out
}

const reachable = new Set()
const queue = []
function visitFile(abs) {
  if (!fs.existsSync(abs)) return
  let content
  try { content = fs.readFileSync(abs, 'utf8') } catch { return }
  for (const ref of refsIn(content)) {
    if (reachable.has(ref)) continue
    reachable.add(ref)
    // 只有文本类才继续往下解析；二进制资源（图片/字体）不会再引用别的 chunk
    if (/\.(js|mjs|css|html|json)$/.test(ref)) queue.push(ref)
  }
}

// 根：index.html
visitFile(ENTRY)
while (queue.length) {
  const name = queue.shift()
  visitFile(path.join(ASSETS, name))
}

// 安全阀：一个正常构建至少有入口 JS + CSS，若解析出的可达文件过少说明正则/目录有问题
if (reachable.size < 3) {
  fail(`仅解析到 ${reachable.size} 个可达文件，疑似解析异常，已中止（不会删除任何文件）`)
}

const orphans = allFiles.filter((f) => !reachable.has(f)).sort()
const sizeOf = (name) => fs.statSync(path.join(ASSETS, name)).size
const totalBytes = orphans.reduce((s, f) => s + sizeOf(f), 0)
const kb = (n) => (n / 1024).toFixed(1) + ' KB'

console.log(`构建目录：${DIST}`)
console.log(`assets 文件 ${allFiles.length} 个 / 可达 ${reachable.size} 个 / 待清理 ${orphans.length} 个（${kb(totalBytes)}）`)
if (!orphans.length) {
  console.log('没有需要清理的旧文件。')
  process.exit(0)
}
console.log('\n将删除的文件：')
for (const f of orphans) console.log(`  ${kb(sizeOf(f)).padStart(10)}  ${f}`)
console.log('')

if (!apply) {
  console.log('[dry-run] 未删除任何文件。确认清单无误后加 --apply 执行。')
  process.exit(0)
}

let removed = 0
let freed = 0
for (const f of orphans) {
  try {
    const size = sizeOf(f)
    fs.unlinkSync(path.join(ASSETS, f))
    removed += 1
    freed += size
  } catch (e) {
    console.error(`删除失败 ${f}: ${e.message}`)
  }
}
console.log(`已删除 ${removed} 个旧文件，释放 ${kb(freed)}。`)
