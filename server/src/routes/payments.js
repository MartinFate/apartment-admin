import { Router } from 'express'
import db from '../db.js'
import { parseRow, todayStr, nowHms, nowLocal } from '../lib/helpers.js'
import { applyMeterReadings, calcUtility, validateUtilityInput } from '../lib/utility.js'
import { setAuditDetail } from '../lib/audit.js'
import { pushEvent } from '../lib/wecom.js'
import { requireRole } from '../auth.js'
import { applyStoreFilter, denyIfOutOfScope } from '../lib/storeScope.js'

const router = Router()
// 财务写操作（收款、硬删收款）仅超级管理员与财务可执行；GET 列表保持登录可读。
const financeWrite = requireRole('admin', 'finance')

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

router.get('/', (req, res) => {
  const { month, keyword } = req.query
  // 非 admin 忽略前端传来的门店筛选，强制锁定本店；叠加两个条件会误查出空集。
  const storeId = req.scope && !req.scope.all ? req.scope.storeId : req.query.storeId
  const where = []
  const params = []
  if (storeId) { where.push('store_id=?'); params.push(+storeId) }
  if (month) { where.push("(substr(p.paid_at,1,7)=? OR substr(p.created_at,1,7)=?)"); params.push(month, month) }
  if (keyword) { where.push('(tenant_name LIKE ? OR room_no LIKE ? OR no LIKE ?)'); const kw = `%${keyword}%`; params.push(kw, kw, kw) }
  applyStoreFilter(req.scope, where, params, 'p.store_id')
  const sql = `SELECT p.*, s.name AS store_name FROM payments p LEFT JOIN stores s ON s.id = p.store_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.id DESC`
  const rows = db.prepare(sql).all(...params)
  res.json({ list: rows.map(parseRow), total: rows.length })
})

router.post('/', financeWrite, (req, res) => {
  const b = req.body || {}

  // 房间 id：优先前端传，否则从租户反查（按抄表计费需要它取上次读数）
  let roomId = b.roomId ? +b.roomId : null
  const tenantRow = b.tenantId ? db.prepare('SELECT id, room_id, store_id FROM tenants WHERE id=?').get(+b.tenantId) : null
  if (!roomId && tenantRow) roomId = tenantRow.room_id || null

  // 门店归属：优先请求里的 storeId，未传时从租户反查；非 admin 不得为别店收款。
  const targetStore = b.storeId || tenantRow?.store_id || null
  if (denyIfOutOfScope(req, res, targetStore)) return
  if (tenantRow && Number(targetStore) !== tenantRow.store_id) {
    return res.status(400).json({ message: '所选租户不属于该门店' })
  }
  if (roomId) {
    const roomStore = db.prepare('SELECT store_id FROM rooms WHERE id=?').get(roomId)?.store_id
    if (roomStore && Number(targetStore) !== roomStore) {
      return res.status(400).json({ message: '所选房间不属于该门店' })
    }
  }

  // 房租部分（未单独传 rentAmount 时沿用 amount，兼容旧调用）
  const utilityError = validateUtilityInput(b, roomId)
  if (utilityError) return res.status(400).json({ message: utilityError })
  if ((b.waterMode || b.electricityMode || b.utilityMode) && !tenantRow) {
    return res.status(400).json({ message: '水电费收款请选择有效租户' })
  }
  const rentAmount = Number(b.rentAmount ?? b.amount) || 0
  // 水电费明细：水/电各自独立（不计/抄表/包月）
  const u = calcUtility(b, roomId)
  const total = round2(rentAmount + u.waterFee + u.electricityFee)
  if (!total || total <= 0) return res.status(400).json({ message: '请输入收取金额' })

  const no = db.prepare("SELECT no FROM payments WHERE no LIKE 'SF%' ORDER BY id DESC LIMIT 1").get()
  let seq = no && no.no ? parseInt(no.no.slice(2), 10) || 0 : 0
  const payNo = `SF${String(seq + 1).padStart(6, '0')}`
  // 审计明细：单号与计费方式是中间件从请求体里拿不全的业务事实
  setAuditDetail(req, {
    paymentNo: payNo,
    amount: total,
    tenantName: b.tenantName || '',
    roomNo: b.roomNo || '',
    waterMode: u.waterMode,
    electricityMode: u.electricityMode
  })
  // 收款时间：日期取前端所选，时间取北京时间当前时刻（修正时区，保证显示到时分秒）
  const paidAtDate = b.paidAt || todayStr()
  const paidAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(paidAtDate)
    ? paidAtDate
    : `${paidAtDate} ${nowHms()}`
  // 收款写入与表读数推进是一个原子单元：任一步失败都不留下「钱收了但读数没变」的脏数据。
  // 网络推送（pushEvent）留在事务外，失败不影响已提交的业务数据。
  const writePayment = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payments (no, tenant_id, tenant_name, store_id, room_no, amount, paid_at, remark,
          rent_amount, utility_mode, water_mode, electricity_mode,
          rent_old_due, rent_new_due,
          water_reading, water_usage, water_price, water_fee,
          electricity_reading, electricity_usage, electricity_price, electricity_fee, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        payNo,
        b.tenantId || null,
        b.tenantName || '',
        b.storeId || null,
        b.roomNo || '',
        total,
        paidAt,
        b.remark || '',
        rentAmount,
        u.utilityMode,
        u.waterMode,
        u.electricityMode,
        b.rentOldDue || '',
        b.rentNewDue || '',
        u.waterReading,
        u.waterUsage,
        u.waterPrice,
        u.waterFee,
        u.electricityReading,
        u.electricityUsage,
        u.electricityPrice,
        u.electricityFee,
        nowLocal()
      )
    // 按抄表收款后，房间水电表读数推进到本次读数
    applyMeterReadings(roomId, b, b.paidAt || todayStr())
    return info.lastInsertRowid
  })
  const newId = writePayment()
  pushEvent('payment_create', {
    tenantName: b.tenantName || '',
    roomNo: b.roomNo || '',
    amount: total,
    paymentNo: payNo,
    paidAt
  }, payNo)
  res.status(201).json(parseRow(db.prepare('SELECT * FROM payments WHERE id=?').get(newId)))
})

router.delete('/:id', financeWrite, (req, res) => {
  const id = +req.params.id
  // 硬删除前留存快照：否则记录消失后审计日志里只剩「谁删了一条 ID」，无法回答删了多少钱。
  const cur = db
    .prepare(
      `SELECT id, no, tenant_name, room_no, amount, paid_at, rent_amount, store_id,
              rent_old_due, rent_new_due, water_fee, electricity_fee
       FROM payments WHERE id=?`
    )
    .get(id)
  if (!cur) return res.status(404).json({ message: '收款记录不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  if (cur) {
    setAuditDetail(req, {
      paymentNo: cur.no,
      tenantName: cur.tenant_name,
      roomNo: cur.room_no,
      before: {
        amount: cur.amount,
        paidAt: cur.paid_at,
        rentAmount: cur.rent_amount,
        rentOldDue: cur.rent_old_due,
        rentNewDue: cur.rent_new_due,
        waterFee: cur.water_fee,
        electricityFee: cur.electricity_fee
      },
      notice: '删除收款记录不会回滚水电表读数'
    })
  }
  db.prepare('DELETE FROM payments WHERE id=?').run(id)
  // 删除属高危动作：除审计日志外，再向企微群推一条可即时看到的提醒
  if (cur) {
    pushEvent('payment_delete', {
      tenantName: cur.tenant_name,
      roomNo: cur.room_no,
      amount: cur.amount,
      paymentNo: cur.no,
      paidAt: cur.paid_at
    }, `payment:${id}:${cur.no}`)
  }
  res.json(true)
})

export default router
