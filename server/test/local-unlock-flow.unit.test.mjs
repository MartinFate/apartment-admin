// 本地解锁流程回归单测（静态源码断言）。
// db.js / UnlockApp.vue 依赖 Capacitor 与 Vue SFC，无法在 Node 直接 import，
// 因此用源码断言锁定本次修复的关键契约，防止后续改动回归。
import { readFileSync } from 'node:fs'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const db = read('../../src/local/db.js')
const boot = read('../../src/local/boot.js')
const unlock = read('../../src/local/UnlockApp.vue')
const crypto = read('../../src/local/crypto.js')

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) {
    pass += 1
    console.log(`  PASS  ${name}`)
  } else {
    fail += 1
    console.log(`  FAIL  ${name} ${extra}`)
  }
}

console.log('=== 本地解锁流程（首次建库 / 免 PIN）===')

// 核心 bug：createConnection 的 mode 必须是 'secret'，
// 'encryption' 会对不存在的库文件调用 cipher.encrypt() 抛 "... not found"。
ok('createConnection 使用 secret 模式（非 encryption）',
  /createConnection\([^)]*'secret'/.test(db))
ok('未出现 encryption 模式建连接',
  !/createConnection\([^)]*'encryption'/.test(db))
ok('DB_MODE 常量导出为 secret', /export const DB_MODE = 'secret'/.test(db))
ok('建连接前先清理旧连接（自愈旧版坏连接）',
  /closeConnection[\s\S]{0,120}createConnection/.test(db))
ok('open 失败时清理坏连接再抛错（不缓存坏 conn）',
  /catch \(e\).*closeConnection/is.test(db))
ok('未再使用 retrieveConnection 复用旧模式连接', !/retrieveConnection/.test(db))

// 初始化标记必须在建库成功之后写入，否则失败会留下 initialized=1 死标记。
const setupIdx = unlock.indexOf('async function setup()')
const finishIdx = unlock.indexOf('await finish(key)', setupIdx)
const initIdx = unlock.indexOf("setPref(PREF.initialized, '1')", setupIdx)
ok('setup 中 initialized 标记写在建库成功之后',
  setupIdx >= 0 && finishIdx >= 0 && initIdx > finishIdx,
  `setup=${setupIdx} finish=${finishIdx} init=${initIdx}`)

// 免 PIN 模式自动解锁失败时，不能回退到要求 PIN 的界面。
ok('boot 传入 resetMode 供免 PIN 失败自救',
  /resetMode/.test(boot) && /noPinMode/.test(boot))
ok('解锁界面提供 resetMode 重建入口', /resetMode/.test(unlock) && /rebuild/.test(unlock))
ok('重建流程先清凭据再删库', /clearCredentials\(\)[\s\S]*resetDb\(\)/.test(unlock))
ok('crypto 提供 clearCredentials 清除全部凭据', /export async function clearCredentials/.test(crypto))
ok('db 提供 resetDb 删除库文件', /export async function resetDb/.test(db))

// 事务嵌套 bug：run/exec 的 transaction 参数必须为 false，
// 否则在 transaction() 块内调用会抛 beginTransactionAlready in transaction。
ok('run 关闭自身事务（避免事务嵌套报错）',
  /export async function run[\s\S]{0,160}conn\.run\(sql, values, false,/.test(db))
ok('exec 关闭自身事务',
  /export async function exec[\s\S]{0,160}conn\.execute\(sql, false/.test(db))
ok('runSQL 的 transaction=true 会 beginTransaction（根因注释在码）',
  /beginTransactionAlready in transaction/.test(db))

// 种子导入失败时不应留下空数据连接。
ok('seed 失败时重置 conn/连接状态',
  /await seed\(\)[\s\S]{0,400}conn = null[\s\S]{0,60}throw e/.test(db))

// 半初始化库（有 users 但业务表空）必须能重新导入种子，不能只看 users 判据。
ok('seed 以 rooms 业务表判据（修复半初始化库 0 数据）',
  /SELECT COUNT\(\*\) AS c FROM rooms[\s\S]{0,120}r\.c > 0\) return/.test(db))
ok('导入种子前先清空业务表（避免半初始化主键冲突）',
  /DELETE FROM \$\{table\}/.test(db) && /INSERT INTO \$\{table\}/.test(db))

// 种子导入仍保留。
ok('首次建库仍导入 CT105 种子', /await seed\(\)/.test(db) && /ct105-seed\.json/.test(db))

console.log(`\n结果：${pass} PASS / ${fail} FAIL`)
if (fail) process.exit(1)
