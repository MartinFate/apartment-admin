import { Router } from 'express'
import db from '../db.js'
import { parseRow, nowLocal } from '../lib/helpers.js'
import { applyStoreFilter, denyIfOutOfScope } from '../lib/storeScope.js'

const router = Router()

router.get('/', (req, res) => {
  const { status, keyword } = req.query
  // 非 admin 忽略前端传来的门店筛选，强制锁定本店；叠加两个条件会误查出空集。
  const storeId = req.scope && !req.scope.all ? req.scope.storeId : req.query.storeId
  const where = []
  const params = []
  if (storeId) { where.push('store_id=?'); params.push(+storeId) }
  if (status) { where.push('status=?'); params.push(status) }
  if (keyword) { where.push('room_no LIKE ?'); params.push(`%${keyword}%`) }
  // 门店隔离：非 admin 强制锁定本店（即使前端传了别店 storeId 也只能看到本店）
  applyStoreFilter(req.scope, where, params, 'store_id')
  const sql = `SELECT * FROM rooms ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY store_id, room_no`
  const rows = db.prepare(sql).all(...params)
  // 当前在住人：取每个房间下 status='active' 的租户姓名（退房后租户变为 left，故在住人为空）
  const resWhere = ["status='active'", 'room_id IS NOT NULL']
  const resParams = []
  applyStoreFilter(req.scope, resWhere, resParams, 'store_id')
  const residents = db
    .prepare(`SELECT room_id, name FROM tenants WHERE ${resWhere.join(' AND ')}`)
    .all(...resParams)
  const residentMap = Object.fromEntries(residents.map((r) => [r.room_id, r.name]))
  const list = rows.map((row) => {
    const o = parseRow(row)
    o.resident = residentMap[o.id] || ''
    return o
  })
  res.json({ list, total: list.length })
})

router.post('/', (req, res) => {
  const { storeId, roomNo, floor, area, type, rent, deposit, status, waterMeter, electricityMeter, meterDate } = req.body || {}
  if (!storeId || !roomNo) return res.status(400).json({ message: '门店与房号必填' })
  if (denyIfOutOfScope(req, res, storeId)) return
  const info = db
    .prepare(
      'INSERT INTO rooms (store_id, room_no, floor, area, type, rent, deposit, status, water_meter, electricity_meter, meter_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
    )
    .run(+storeId, roomNo, floor || 0, area || 0, type || '', rent || 0, deposit || 0, status || 'empty', waterMeter || 0, electricityMeter || 0, meterDate || '', nowLocal())
  res.status(201).json(parseRow(db.prepare('SELECT * FROM rooms WHERE id=?').get(info.lastInsertRowid)))
})

router.put('/:id', (req, res) => {
  const id = +req.params.id
  const { storeId, roomNo, floor, area, type, rent, deposit, status, waterMeter, electricityMeter, meterDate } = req.body || {}
  const cur = db.prepare('SELECT * FROM rooms WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '房源不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  const nextStore = storeId ? +storeId : cur.store_id
  if (denyIfOutOfScope(req, res, nextStore)) return
  // 房间跨店时必须无在住租户，否则租户的 store_id 与房间不一致，房态与账单会错乱。
  if (nextStore !== cur.store_id) {
    const occupied = db.prepare("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1").get(id)
    if (occupied) return res.status(400).json({ message: '该房间有在住租户，不能转移门店' })
  }
  db.prepare('UPDATE rooms SET store_id=?, room_no=?, floor=?, area=?, type=?, rent=?, deposit=?, status=?, water_meter=?, electricity_meter=?, meter_date=? WHERE id=?').run(
    nextStore,
    roomNo ?? cur.room_no,
    floor ?? cur.floor,
    area ?? cur.area,
    type ?? cur.type,
    rent ?? cur.rent,
    deposit ?? cur.deposit,
    status ?? cur.status,
    waterMeter ?? cur.water_meter,
    electricityMeter ?? cur.electricity_meter,
    meterDate ?? cur.meter_date,
    id
  )
  res.json(parseRow(db.prepare('SELECT * FROM rooms WHERE id=?').get(id)))
})

router.delete('/:id', (req, res) => {
  const id = +req.params.id
  const cur = db.prepare('SELECT store_id FROM rooms WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '房源不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  // 有在住租户时禁止删除，避免租户的 room_id 悬空、房态统计错乱
  const occupied = db
    .prepare("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1")
    .get(id)
  if (occupied) return res.status(400).json({ message: '该房间有在住租户，请先办理退房再删除' })
  // 清空历史租户的房间引用与删除房间必须原子，避免留下悬空 room_id。
  db.transaction(() => {
    db.prepare('UPDATE tenants SET room_id=NULL WHERE room_id=?').run(id)
    db.prepare('DELETE FROM rooms WHERE id=?').run(id)
  })()
  res.json(true)
})

export default router
