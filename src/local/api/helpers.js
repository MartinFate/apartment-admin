import { run } from '../db'
import { nowLocal } from '../logic'
import { getPref, PREF } from '../crypto'

function mask(value) {
  if (value === undefined || value === null) return value
  const s = String(value)
  if (s.length <= 8) return '*'.repeat(s.length)
  return `${s.slice(0, 3)}****${s.slice(-2)}`
}

function sanitize(detail) {
  if (!detail || typeof detail !== 'object') return ''
  const out = {}
  for (const [k, v] of Object.entries(detail)) {
    if (/password|token|authorization/i.test(k)) out[k] = '***'
    else if (/idcard|idCard/i.test(k)) out[k] = mask(v)
    else if (typeof v === 'object' && v !== null) out[k] = JSON.stringify(v).slice(0, 4000)
    else out[k] = v
  }
  return JSON.stringify(out).slice(0, 4000)
}

export async function audit(module, action, detail = {}, targetId = '', targetLabel = '', status = 'success') {
  const actorName = (await getPref(PREF.ownerName)) || '本机用户'
  await run(
    `INSERT INTO audit_logs (ts, actor_id, actor_name, actor_role, action, module, target_id, target_label,
      method, path, ip, user_agent, status, status_code, detail, request_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      nowLocal(), 1, actorName, 'admin', action, module, String(targetId || ''), String(targetLabel || ''),
      'LOCAL', `local://${module}`, '', 'AndroidLocal', status, status === 'success' ? 200 : 400,
      sanitize(detail), ''
    ]
  )
}

// 让组件 catch 里的 e?.response?.data?.message 与远程版保持一致
export function fail(message, status = 400) {
  const err = new Error(message)
  err.status = status
  err.response = { status, data: { message } }
  return err
}
