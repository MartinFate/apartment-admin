import { Router } from 'express'
import db from '../db.js'
import { syncRoomStatus, parseRow, todayStr, nowHms, nowLocal } from '../lib/helpers.js'
import { applyMeterReadings, calcUtility, validateUtilityInput } from '../lib/utility.js'
import { setAuditDetail } from '../lib/audit.js'
import { pushEvent } from '../lib/wecom.js'
import { requireRole } from '../auth.js'
import { applyStoreFilter, denyIfOutOfScope } from '../lib/storeScope.js'

const router = Router()
// 财务写操作（房租收缴、改到期日）仅超级管理员与财务可执行。
// 注意：办理入住（POST /）虽会自动生成首期收款，但那是入住流程的一部分，仍保持原权限。
const financeWrite = requireRole('admin', 'finance')

function roomNoOf(roomId) {
  if (!roomId) return ''
  return db.prepare('SELECT room_no FROM rooms WHERE id=?').get(roomId)?.room_no || ''
}

function storeNameOf(storeId) {
  if (!storeId) return ''
  return db.prepare('SELECT name FROM stores WHERE id=?').get(storeId)?.name || ''
}

router.get('/', (req, res) => {
  const { status, keyword } = req.query
  // 非 admin 忽略前端传来的门店筛选，强制锁定本店；叠加两个条件会误查出空集。
  const storeId = req.scope && !req.scope.all ? req.scope.storeId : req.query.storeId
  const where = []
  const params = []
  if (storeId) { where.push('store_id=?'); params.push(+storeId) }
  if (status) { where.push('status=?'); params.push(status) }
  if (keyword) { where.push('(name LIKE ? OR phone LIKE ?)'); const kw = `%${keyword}%`; params.push(kw, kw) }
  applyStoreFilter(req.scope, where, params, 'store_id')
  const sql = `SELECT * FROM tenants ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`
  const rows = db.prepare(sql).all(...params)
  res.json({ list: rows.map(parseRow), total: rows.length })
})

router.post('/', (req, res) => {
  const b = req.body || {}
  if (!b.name) return res.status(400).json({ message: '姓名必填' })
  if (!b.storeId) return res.status(400).json({ message: '请选择门店' })
  if (!b.roomId) return res.status(400).json({ message: '请选择入住房间' })
  if (denyIfOutOfScope(req, res, b.storeId)) return
  const targetRoom = db.prepare('SELECT * FROM rooms WHERE id=?').get(+b.roomId)
  if (!targetRoom) return res.status(400).json({ message: '入住房间不存在' })
  if (targetRoom.store_id !== +b.storeId) return res.status(400).json({ message: '所选房间不属于该门店' })
  // 入住底数默认沿用房源最近读数，也允许录入实际入住读数（如换表后的新读数）。
  const readingValue = (value, fallback) => value === undefined || value === null || value === '' ? Number(fallback) || 0 : Number(value)
  const checkinWaterReading = readingValue(b.waterReading, targetRoom.water_meter)
  const checkinElectricityReading = readingValue(b.electricityReading, targetRoom.electricity_meter)
  if (!Number.isFinite(checkinWaterReading) || checkinWaterReading < 0 || !Number.isFinite(checkinElectricityReading) || checkinElectricityReading < 0) {
    return res.status(400).json({ message: '入住水电表读数须为不小于 0 的数字' })
  }
  const checkinMeterDate = b.checkInDate || todayStr()
  const firstPaymentRemark = b.firstPaymentRemark !== undefined
    ? String(b.firstPaymentRemark || '').trim()
    : '入住首期房租'
  if (b.status !== 'left') {
    const occupied = db
      .prepare("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1")
      .get(+b.roomId)
    if (occupied) return res.status(400).json({ message: '该房间已有在住租户，不能重复入住' })
  }
  // 入住是三步写（租户 + 房态联动 + 首期账单），必须同成同败：
  // 否则会出现「租户已入住但没生成首期账单」或「房态还没变 rented」的不一致。
  const rentAmount = b.rent ? +b.rent : 0
  const checkin = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO tenants (name, phone, id_card, store_id, room_id, check_in_date, contract_end, rent_due_date,
          checkin_water_reading, checkin_electricity_reading, checkin_meter_date, deposit, rent, status, attachments, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        b.name,
        b.phone || '',
        b.idCard || '',
        +b.storeId,
        b.roomId ? +b.roomId : null,
        b.checkInDate || '',
        b.contractEnd || '',
        b.rentDueDate || '',
        checkinWaterReading,
        checkinElectricityReading,
        checkinMeterDate,
        b.deposit ? +b.deposit : 0,
        b.rent ? +b.rent : 0,
        b.status || 'active',
        JSON.stringify(b.attachments || {}),
        nowLocal()
      )
    const newId = info.lastInsertRowid
    syncRoomStatus(b.roomId ? +b.roomId : null)
    // 入住抄表与租户、房态、首期账单同一事务提交，后续水电费以本次底数为起算点。
    if ((b.status || 'active') !== 'left') {
      applyMeterReadings(+b.roomId, {
        waterMode: 'meter',
        electricityMode: 'meter',
        waterReading: checkinWaterReading,
        electricityReading: checkinElectricityReading
      }, checkinMeterDate)
    }
    // 新办理入住：自动生成首期房租收款记录（编辑 PUT 不触发此逻辑）
    let firstPayNo = ''
    if (rentAmount > 0) {
      const lastPay = db.prepare("SELECT no FROM payments WHERE no LIKE 'SF%' ORDER BY id DESC LIMIT 1").get()
      const seq = lastPay && lastPay.no ? parseInt(lastPay.no.slice(2), 10) || 0 : 0
      firstPayNo = `SF${String(seq + 1).padStart(6, '0')}`
      // 收款时间取实际录入时间（今天，北京时间带时分秒）；房租覆盖区间：起=入住日，止=房租到期日
      db.prepare(
        `INSERT INTO payments (no, tenant_id, tenant_name, store_id, room_no, amount, paid_at, remark,
          rent_amount, rent_old_due, rent_new_due, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        firstPayNo,
        newId,
        b.name,
        +b.storeId,
        roomNoOf(b.roomId ? +b.roomId : null),
        rentAmount,
        nowLocal(),
        firstPaymentRemark,
        rentAmount,
        b.checkInDate || '',
        b.rentDueDate || '',
        nowLocal()
      )
    }
    return { newId, firstPayNo }
  })
  const { newId, firstPayNo } = checkin()
  if (firstPayNo) {
    setAuditDetail(req, {
      firstPaymentNo: firstPayNo,
      firstRentAmount: rentAmount,
      firstPaymentRemark,
      checkinWaterReading,
      checkinElectricityReading,
      checkinMeterDate,
      tenantName: b.name,
      roomNo: roomNoOf(b.roomId ? +b.roomId : null)
    })
  }
  // 企微推送：事务提交后执行，失败不影响本次入住结果
  pushEvent('checkin', {
    tenantName: b.name,
    storeName: storeNameOf(b.storeId),
    roomNo: roomNoOf(b.roomId ? +b.roomId : null),
    checkInDate: b.checkInDate || '',
    rent: rentAmount,
    firstPaymentNo: firstPayNo
  }, `tenant:${newId}`)
  res.status(201).json(parseRow(db.prepare('SELECT * FROM tenants WHERE id=?').get(newId)))
})

router.put('/:id', (req, res) => {
  const id = +req.params.id
  const b = req.body || {}
  const cur = db.prepare('SELECT * FROM tenants WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '租户不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  const oldRoom = cur.room_id
  const newRoom = b.roomId !== undefined ? (b.roomId ? +b.roomId : null) : cur.room_id
  const newStatus = b.status !== undefined ? b.status : cur.status
  const nextStore = b.storeId ? +b.storeId : cur.store_id
  if (denyIfOutOfScope(req, res, nextStore)) return
  // 租户跨店会让已生成的收款记录 store_id 与租户不一致，历史财务归属无法自洽；
  // 需要在新门店重新入住，而不是把已有租户挪过去。
  if (nextStore !== cur.store_id) {
    return res.status(400).json({ message: '不支持跨门店转移租户，请在目标门店重新办理入住' })
  }
  if (newRoom && newStatus !== 'left') {
    const roomRow = db.prepare('SELECT store_id FROM rooms WHERE id=?').get(newRoom)
    if (!roomRow) return res.status(400).json({ message: '所选房间不存在' })
    if (roomRow.store_id !== nextStore) return res.status(400).json({ message: '所选房间不属于该门店' })
  }
  // 退房时间：状态变为 left 时记录（恢复入住则清空），保证与首页退房按钮口径一致
  const checkoutDate = newStatus === 'left'
    ? (cur.status !== 'left' ? nowLocal() : (cur.check_out_date || nowLocal()))
    : ''
  if (newRoom && newStatus !== 'left') {
    const occupied = db
      .prepare("SELECT 1 FROM tenants WHERE room_id=? AND status='active' AND id!=? LIMIT 1")
      .get(newRoom, id)
    if (occupied) return res.status(400).json({ message: '该房间已有在住租户，不能重复入住' })
  }
  const newAttachments = b.attachments !== undefined ? JSON.stringify(b.attachments) : cur.attachments
  // 租户字段更新与新旧房间房态联动必须原子：否则换房时会出现两个房间状态都错乱。
  db.transaction(() => {
    db.prepare(
      `UPDATE tenants SET name=?, phone=?, id_card=?, store_id=?, room_id=?, check_in_date=?, contract_end=?, rent_due_date=?, deposit=?, rent=?, status=?, attachments=?, check_out_date=? WHERE id=?`
    ).run(
      b.name ?? cur.name,
      b.phone ?? cur.phone,
      b.idCard ?? cur.id_card,
      b.storeId ? +b.storeId : cur.store_id,
      newRoom,
      b.checkInDate ?? cur.check_in_date,
      b.contractEnd ?? cur.contract_end,
      b.rentDueDate ?? cur.rent_due_date,
      b.deposit !== undefined ? +b.deposit : cur.deposit,
      b.rent !== undefined ? +b.rent : cur.rent,
      b.status ?? cur.status,
      newAttachments,
      checkoutDate,
      id
    )
    syncRoomStatus(oldRoom)
    if (newRoom && newRoom !== oldRoom) syncRoomStatus(newRoom)
  })()
  // 审计明细：记录关键字段改前 / 改后，便于区分「续缴顺延」与「手动改到期日」
  setAuditDetail(req, {
    tenantName: cur.name,
    before: {
      name: cur.name,
      roomNo: roomNoOf(cur.room_id),
      rent: cur.rent,
      rentDueDate: cur.rent_due_date,
      status: cur.status
    },
    after: {
      name: b.name ?? cur.name,
      roomNo: roomNoOf(newRoom),
      rent: b.rent !== undefined ? +b.rent : cur.rent,
      rentDueDate: b.rentDueDate ?? cur.rent_due_date,
      status: b.status ?? cur.status
    }
  })
  // 编辑页里把状态改为已退租，与专用退房接口同样推送，避免漏通知
  if (newStatus === 'left' && cur.status !== 'left') {
    pushEvent('checkout', {
      tenantName: cur.name,
      storeName: storeNameOf(cur.store_id),
      roomNo: roomNoOf(newRoom),
      checkOutDate: checkoutDate
    }, `tenant:${id}:${checkoutDate}`)
  }
  res.json(parseRow(db.prepare('SELECT * FROM tenants WHERE id=?').get(id)))
})

router.delete('/:id', (req, res) => {
  const id = +req.params.id
  const cur = db.prepare('SELECT * FROM tenants WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '租户不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  if (cur) {
    setAuditDetail(req, {
      tenantName: cur.name,
      before: {
        name: cur.name,
        phone: cur.phone,
        roomNo: roomNoOf(cur.room_id),
        status: cur.status,
        rentDueDate: cur.rent_due_date,
        checkInDate: cur.check_in_date
      }
    })
  }
  db.transaction(() => {
    db.prepare('DELETE FROM tenants WHERE id=?').run(id)
    syncRoomStatus(cur?.room_id)
  })()
  res.json(true)
})

// 内联修改房租到期日（工作台直接改）
router.post('/:id/due-date', financeWrite, (req, res) => {
  const id = +req.params.id
  const { rentDueDate } = req.body || {}
  if (!rentDueDate) return res.status(400).json({ message: '请选择日期' })
  const cur = db.prepare('SELECT name, room_id, rent_due_date, store_id FROM tenants WHERE id=?').get(id)
  if (!cur) return res.status(404).json({ message: '租户不存在' })
  if (denyIfOutOfScope(req, res, cur.store_id)) return
  setAuditDetail(req, {
    tenantName: cur?.name || '',
    roomNo: roomNoOf(cur?.room_id),
    before: { rentDueDate: cur?.rent_due_date || '' },
    after: { rentDueDate }
  })
  db.prepare('UPDATE tenants SET rent_due_date=? WHERE id=?').run(rentDueDate, id)
  pushEvent('due_date', {
    tenantName: cur?.name || '',
    roomNo: roomNoOf(cur?.room_id),
    before: cur?.rent_due_date || '',
    after: rentDueDate
  }, `tenant:${id}:${rentDueDate}`)
  res.json(parseRow(db.prepare('SELECT * FROM tenants WHERE id=?').get(id)))
})

// 房租收缴：生成收款记录（含水电费）+ 顺延到期日 + 推进水电表读数
router.post('/:id/collect', financeWrite, (req, res) => {
  const id = +req.params.id
  const b = req.body || {}
  const t = db.prepare('SELECT * FROM tenants WHERE id=?').get(id)
  if (!t) return res.status(404).json({ message: '租户不存在' })
  if (denyIfOutOfScope(req, res, t.store_id)) return
  if (!b.newDue) return res.status(400).json({ message: '请选择房租延期日' })
  const utilityError = validateUtilityInput(b, t.room_id)
  if (utilityError) return res.status(400).json({ message: utilityError })

  const rentAmount = Number(b.rentAmount ?? b.amount) || 0
  const u = calcUtility(b, t.room_id)
  const total = Math.round((rentAmount + u.waterFee + u.electricityFee) * 100) / 100
  if (!total || total <= 0) return res.status(400).json({ message: '请输入收取金额' })

  const no = db.prepare("SELECT no FROM payments WHERE no LIKE 'SF%' ORDER BY id DESC LIMIT 1").get()
  let seq = no && no.no ? parseInt(no.no.slice(2), 10) || 0 : 0
  const payNo = `SF${String(seq + 1).padStart(6, '0')}`
  setAuditDetail(req, {
    paymentNo: payNo,
    amount: total,
    tenantName: t.name,
    roomNo: roomNoOf(t.room_id),
    before: { rentDueDate: t.rent_due_date || '' },
    after: { rentDueDate: b.newDue },
    waterMode: u.waterMode,
    electricityMode: u.electricityMode
  })
  // 收款时间：日期取前端所选，时间取北京时间当前时刻（修正时区，保证显示到时分秒）
  const paidAtDate = b.paidAt || todayStr()
  const paidAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(paidAtDate)
    ? paidAtDate
    : `${paidAtDate} ${nowHms()}`
  // 收款三段写（收款记录 + 房租到期日 + 水电表读数）必须原子：
  // 任一步失败都回滚，杜绝「钱收了但到期日没顺延 / 表读数没推进」的脏数据。
  db.transaction(() => {
    db.prepare(
      `INSERT INTO payments (no, tenant_id, tenant_name, store_id, room_no, amount, paid_at, remark,
        rent_amount, utility_mode, water_mode, electricity_mode,
        rent_old_due, rent_new_due,
        water_reading, water_usage, water_price, water_fee,
        electricity_reading, electricity_usage, electricity_price, electricity_fee, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      payNo,
      t.id,
      t.name,
      t.store_id,
      roomNoOf(t.room_id),
      total,
      paidAt,
      b.remark || '',
      rentAmount,
      u.utilityMode,
      u.waterMode,
      u.electricityMode,
      t.rent_due_date || '',
      b.newDue,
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
    db.prepare('UPDATE tenants SET rent_due_date=? WHERE id=?').run(b.newDue, id)
    applyMeterReadings(t.room_id, b, b.paidAt || todayStr())
  })()
  pushEvent('collect', {
    tenantName: t.name,
    storeName: storeNameOf(t.store_id),
    roomNo: roomNoOf(t.room_id),
    amount: total,
    paymentNo: payNo,
    oldDue: t.rent_due_date || '',
    newDue: b.newDue,
    waterMode: u.waterMode,
    electricityMode: u.electricityMode,
    waterFee: u.waterFee,
    electricityFee: u.electricityFee
  }, payNo)
  res.json(parseRow(db.prepare('SELECT * FROM tenants WHERE id=?').get(id)))
})

// 退房：租户置为已退租(left)，对应房间置为待清扫(cleaning)，等待保洁后由管理员改为空置
router.post('/:id/checkout', (req, res) => {
  const id = +req.params.id
  const t = db.prepare('SELECT * FROM tenants WHERE id=?').get(id)
  if (!t) return res.status(404).json({ message: '租户不存在' })
  if (denyIfOutOfScope(req, res, t.store_id)) return
  // 记录退房时间（北京时间，带时分秒）
  const outAt = nowLocal()
  const roomNo = roomNoOf(t.room_id)
  // 租户置为已退租 + 房间置为待清扫必须原子，避免「人退了但房间还显示已租」。
  db.transaction(() => {
    db.prepare("UPDATE tenants SET status='left', check_out_date=? WHERE id=?").run(outAt, id)
    // 房间直接置为待清扫：不调用 syncRoomStatus（否则会因无在住租户被判为空置）
    if (t.room_id) {
      db.prepare("UPDATE rooms SET status='cleaning' WHERE id=?").run(t.room_id)
    }
  })()
  setAuditDetail(req, {
    tenantName: t.name,
    roomNo,
    before: { status: t.status, rentDueDate: t.rent_due_date || '' },
    after: { status: 'left', checkOutDate: outAt, roomStatus: 'cleaning' }
  })
  pushEvent('checkout', {
    tenantName: t.name,
    storeName: storeNameOf(t.store_id),
    roomNo,
    checkOutDate: outAt
  }, `tenant:${id}:${outAt}`)
  res.json(parseRow(db.prepare('SELECT * FROM tenants WHERE id=?').get(id)))
})

export default router
