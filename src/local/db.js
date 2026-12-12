// 本地加密数据库：SQLCipher（@capacitor-community/sqlite）。
// 数据库文件落在 App 私有目录，密钥来自 Keystore，解锁前不打开连接。
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite'
import { SCHEMA_SQL, TABLES } from './schema'
import seedPack from './seed/ct105-seed.json'

const DB_NAME = 'apartment_local'
const sqlite = new SQLiteConnection(CapacitorSQLite)
let conn = null
let dbKey = ''

export function isOpen() {
  return !!conn
}

export async function openDb(key) {
  if (conn) return conn
  await sqlite.checkConnectionsConsistency()
  // 加密库的 key 必须在建连接前通过 setEncryptionSecret 设置；
  // SQLiteDBConnection 的 open()/execute() 都是位置参数，不能传对象，
  // 否则 Android 原生层会把对象当 SQL 字符串处理，抛 .replace() on null。
  await sqlite.setEncryptionSecret(key)
  // mode 必须是 'secret'：@capacitor-community/sqlite 里
  // 'encryption' 表示「把已存在的明文库转换成加密库」，会对库文件调用
  // UtilsSQLCipher.encrypt()，文件不存在时抛 "... not found"（首次建库必现）。
  // 'secret' 才会用上面的密钥 openOrCreateDatabase，正确地新建/打开加密库。
  // 先清理同名旧连接（可能是旧版用 encryption 模式注册的坏连接），确保始终用 secret 重建。
  try { await sqlite.closeConnection(DB_NAME, false) } catch { /* 无同名连接时忽略 */ }
  const c = await sqlite.createConnection(DB_NAME, true, 'secret', 1, false)
  try {
    await c.open()
    await c.execute(SCHEMA_SQL)
  } catch (e) {
    // 打开失败不要把坏连接缓存到模块变量，否则下次 if(conn) return 直接返回坏对象。
    try { await sqlite.closeConnection(DB_NAME, false) } catch { /* 连接可能尚未建立 */ }
    throw e
  }
  conn = c
  dbKey = key
  try {
    await seed()
  } catch (e) {
    // 种子导入失败时不要留下一个"已解锁但空数据"的连接，否则用户会看到 0 数据
    // 且下次 openDb 直接 return 旧连接，无法重试。重置状态让下次能干净重建。
    try { await c.close() } catch { /* 忽略关闭异常 */ }
    try { await sqlite.closeConnection(DB_NAME, false) } catch { /* 忽略 */ }
    conn = null
    dbKey = ''
    throw e
  }
  return conn
}

// 供离线单测校验：新建加密库应使用的 mode。
export const DB_MODE = 'secret'

// 重置本地库：关闭连接并删除库文件，用于凭据失效后的重建自救。
export async function resetDb() {
  if (conn) {
    try { await conn.close() } catch { /* 忽略关闭异常 */ }
    conn = null
  }
  try { await sqlite.closeConnection(DB_NAME, false) } catch { /* 连接可能不存在 */ }
  await CapacitorSQLite.deleteDatabase({ database: DB_NAME })
  dbKey = ''
}

// 换 PIN 时必须 rekey，否则新密钥打不开旧数据
export async function rekeyDb(newKey) {
  if (!conn) throw new Error('数据库未打开')
  await conn.execute(`PRAGMA rekey = '${newKey}';`)
  await sqlite.setEncryptionSecret(newKey)
  dbKey = newKey
}

export async function closeDb() {
  if (!conn) return
  await conn.close()
  try { await sqlite.closeConnection(DB_NAME, false) } catch { /* 忽略重复关闭 */ }
  conn = null
  dbKey = ''
}

export function currentKey() {
  return dbKey
}

export async function all(sql, values = []) {
  if (!conn) throw new Error('数据库未解锁')
  const res = await conn.query(sql, values, false)
  return res.values || []
}

export async function get(sql, values = []) {
  const rows = await all(sql, values)
  return rows[0] || null
}

// 注意：transaction 参数必须为 false。插件的 runSQL 里 transaction=true 会自行
// beginTransaction()；若在 transaction() 块（已 begin）内调用会抛
// "beginTransactionAlready in transaction"（种子导入/备份恢复必现）。
// 事务统一由 transaction() 显式管理，单条语句用 SQLite 隐式事务自动提交即可。
export async function run(sql, values = []) {
  if (!conn) throw new Error('数据库未解锁')
  return conn.run(sql, values, false, 'no', false)
}

export async function exec(sql) {
  if (!conn) throw new Error('数据库未解锁')
  return conn.execute(sql, false, false)
}

export async function transaction(fn) {
  if (!conn) throw new Error('数据库未解锁')
  await conn.beginTransaction()
  try {
    const result = await fn()
    await conn.commitTransaction()
    return result
  } catch (err) {
    try { await conn.rollbackTransaction() } catch { /* 回滚失败不改变原始错误 */ }
    throw err
  }
}

export function lastId(result) {
  return Number(result?.changes?.lastId ?? result?.lastInsertRowid ?? 0)
}

// 本地单机账号：解锁即拥有管理员权限，不设应用内密码。
// 只建一个用户 + 一个空门店，避免把服务端的演示租客混进真实账本。
async function seed() {
  const now = nowLocalSeed()
  // 以「业务数据表是否有数据」作为是否已初始化的判据，而不是 users 表。
  // 早期失败版本会在建完 users 后、导入种子时报错，留下「有账号但业务表全空」的
  // 半初始化库；若仍按 users 判据就会跳过种子，覆盖安装后一直显示 0 数据。
  const r = await get('SELECT COUNT(*) AS c FROM rooms')
  if (r && r.c > 0) return

  // 半初始化库可能已有本机管理员账号，先补齐再导种子，避免重复账号。
  const u = await get('SELECT COUNT(*) AS c FROM users')
  if (!u || u.c === 0) {
    // 本机管理员账号始终独立创建，不导入 CT105 的账号与密码哈希
    await run('INSERT INTO users (username, password_hash, name, role, status, created_at) VALUES (?,?,?,?,?,?)', [
      'local', '', '本机用户', 'admin', 'active', now
    ])
  }

  // 首次建库导入内置的 CT105 业务数据（不含附件），让装上就有数据可测。
  // 用事务保证原子性；按列名插入，只写目标库存在的列，忽略种子里多出的列。
  if (seedPack?.format === 'apartment-local-backup' && seedPack.tables) {
    await transaction(async () => {
      for (const table of TABLES) {
        if (table === 'users') continue
        // 先清空再导入：半初始化库可能残留部分业务记录，显式 id 插入会主键冲突。
        await run(`DELETE FROM ${table}`)
        const rows = seedPack.tables[table]
        if (!Array.isArray(rows) || !rows.length) continue
        const info = await all(`PRAGMA table_info(${table})`)
        const allowed = new Set(info.map((c) => c.name))
        const cols = Object.keys(rows[0]).filter((c) => allowed.has(c))
        // 显式带上 id，保序并维持表间引用关系
        const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
        for (const row of rows) {
          await run(sql, cols.map((c) => row[c] ?? null))
        }
      }
    })
    return
  }

  // 没有内置种子时的空库初始化
  await run(
    'INSERT INTO stores (code, name, address, manager, phone, status, created_at) VALUES (?,?,?,?,?,?,?)',
    ['000001', '本地公寓', '', '', '', 'active', now]
  )
}

function nowLocalSeed() {
  const sh = new Date(Date.now() + 8 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return `${sh.getUTCFullYear()}-${p(sh.getUTCMonth() + 1)}-${p(sh.getUTCDate())} ${p(sh.getUTCHours())}:${p(sh.getUTCMinutes())}:${p(sh.getUTCSeconds())}`
}
