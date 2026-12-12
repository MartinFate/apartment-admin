// 本地单机备份：整库 JSON + 附件 base64。
// 导入会覆盖现有数据，执行前自动再导出一份当前快照，避免误操作不可恢复。
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { all, run, transaction } from './db'
import { TABLES } from './schema'
import { nowLocal } from './logic'

const BACKUP_DIR = 'apartment-backup'
const FILE_ROOT = 'apartment/tenants'

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function readAllAttachmentFiles() {
  const out = {}
  let entries = []
  try {
    entries = (await Filesystem.readdir({ path: FILE_ROOT, directory: Directory.Data })).files || []
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.type !== 'directory') continue
    let files = []
    try {
      files = (await Filesystem.readdir({ path: `${FILE_ROOT}/${entry.name}`, directory: Directory.Data })).files || []
    } catch {
      continue
    }
    for (const f of files) {
      if (f.type !== 'file') continue
      const path = `${FILE_ROOT}/${entry.name}/${f.name}`
      try {
        const { data } = await Filesystem.readFile({ path, directory: Directory.Data })
        out[path] = data
      } catch {
        /* 单个附件损坏不影响整库导出 */
      }
    }
  }
  return out
}

async function exportJson() {
  const tables = {}
  for (const table of TABLES) tables[table] = await all(`SELECT * FROM ${table}`)
  return JSON.stringify({
    format: 'apartment-local-backup',
    version: 1,
    exportedAt: nowLocal(),
    tables,
    files: await readAllAttachmentFiles()
  })
}

async function saveBackup() {
  const json = await exportJson()
  const name = `apartment-${stamp()}.json`
  await Filesystem.writeFile({
    path: `${BACKUP_DIR}/${name}`,
    data: json,
    directory: Directory.Documents,
    encoding: Encoding.UTF8,
    recursive: true
  })
  return name
}

async function listBackups() {
  try {
    const { files } = await Filesystem.readdir({ path: BACKUP_DIR, directory: Directory.Documents })
    return (files || []).filter((f) => f.type === 'file' && f.name.endsWith('.json')).map((f) => f.name).sort()
  } catch {
    return []
  }
}

async function readBackup(name) {
  const { data } = await Filesystem.readFile({
    path: `${BACKUP_DIR}/${name}`,
    directory: Directory.Documents,
    encoding: Encoding.UTF8
  })
  return data
}

async function restoreFromText(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json
  if (parsed?.format !== 'apartment-local-backup' || parsed.version !== 1 || !parsed.tables) {
    throw new Error('备份文件格式不正确或版本不兼容')
  }
  // 覆盖前留一份当前快照
  await saveBackup()

  await transaction(async () => {
    for (const table of TABLES) {
      const rows = parsed.tables[table]
      if (!Array.isArray(rows)) continue
      await run(`DELETE FROM ${table}`)
      if (!rows.length) continue
      const info = await all(`PRAGMA table_info(${table})`)
      const allowed = new Set(info.map((c) => c.name))
      const cols = Object.keys(rows[0]).filter((c) => allowed.has(c))
      const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
      for (const row of rows) await run(sql, cols.map((c) => row[c] ?? null))
    }
  })

  for (const [path, data] of Object.entries(parsed.files || {})) {
    await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true })
  }
  return { restored: true, fileCount: Object.keys(parsed.files || {}).length }
}

export const backupApi = {
  exportJson,
  saveBackup,
  listBackups,
  readBackup,
  restoreFromText
}
