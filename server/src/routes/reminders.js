import { Router } from 'express'
import db from '../db.js'
import { parseRow, nowLocal } from '../lib/helpers.js'
import { pushEvent } from '../lib/wecom.js'
import { applyStoreFilter, denyIfOutOfScope } from '../lib/storeScope.js'

const router = Router()

router.get('/', (req, res) => {
  const { status } = req.query
  const where = []
  const params = []
  if (status) { where.push('status=?'); params.push(status) }
  applyStoreFilter(req.scope, where, params, 'store_id')
  const rows = db
    .prepare(`SELECT * FROM reminders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`)
    .all(...params)
  res.json({ list: rows.map(parseRow), total: rows.length })
})

router.post('/', (req, res) => {
  const b = req.body || {}
  // 归属以租户为准；无租户的通用提醒则按当前作用域（admin 可用 body.storeId 指定）。
  const tenantRow = b.tenantId ? db.prepare('SELECT id, store_id FROM tenants WHERE id=?').get(+b.tenantId) : null
  const targetStore = tenantRow
    ? tenantRow.store_id
    : (req.scope?.all ? (b.storeId || null) : (req.scope?.storeId || null))
  if (denyIfOutOfScope(req, res, targetStore)) return

  // 防连点 / 网络重试：同一租户、相同内容、60 秒内已发过的未读提醒直接复用，
  // 避免列表里出现多条一模一样的催租记录（前端也有 doing 标志，这里是服务端兜底）。
  const since = nowLocal(new Date(Date.now() - 60 * 1000))
  const dupWhere = ['tenant_id IS ?', 'type=?', 'content=?', "status='unread'", 'created_at>=?']
  const dupParams = [b.tenantId || null, b.type || '', b.content || '', since]
  applyStoreFilter(req.scope, dupWhere, dupParams, 'store_id')
  const dup = db
    .prepare(`SELECT * FROM reminders WHERE ${dupWhere.join(' AND ')} ORDER BY id DESC LIMIT 1`)
    .get(...dupParams)
  // 命中去重时不重复推送，天然避开企微机器人 20 条/分钟的频率限制
  if (dup) return res.status(200).json(parseRow(dup))

  const info = db
    .prepare(
      'INSERT INTO reminders (tenant_id, tenant_name, store_id, store_name, room_no, type, content, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)'
    )
    .run(
      b.tenantId || null,
      b.tenantName || '',
      targetStore,
      b.storeName || '',
      b.roomNo || '',
      b.type || '',
      b.content || '',
      'unread',
      nowLocal()
    )
  pushEvent('reminder', {
    tenantName: b.tenantName || '',
    storeName: b.storeName || '',
    roomNo: b.roomNo || '',
    content: b.content || ''
  }, `reminder:${info.lastInsertRowid}`)
  res.status(201).json(parseRow(db.prepare('SELECT * FROM reminders WHERE id=?').get(info.lastInsertRowid)))
})

router.put('/:id/read', (req, res) => {
  const id = +req.params.id
  const cur = db.prepare('SELECT store_id FROM reminders WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '提醒不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  db.prepare("UPDATE reminders SET status='read' WHERE id=?").run(id)
  res.json(parseRow(db.prepare('SELECT * FROM reminders WHERE id=?').get(id)))
})

router.delete('/:id', (req, res) => {
  const id = +req.params.id
  const cur = db.prepare('SELECT store_id FROM reminders WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '提醒不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  db.prepare('DELETE FROM reminders WHERE id=?').run(id)
  res.json(true)
})

router.get('/unread-count', (req, res) => {
  const where = ["status='unread'"]
  const params = []
  applyStoreFilter(req.scope, where, params, 'store_id')
  const c = db.prepare(`SELECT COUNT(*) AS c FROM reminders WHERE ${where.join(' AND ')}`).get(...params).c
  res.json({ count: c })
})

export default router
