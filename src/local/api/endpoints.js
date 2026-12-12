// 本地单机版全部业务端点：与 server/src/routes/* 同契约、同业务口径。
// 组件通过 @/api 拿到这些对象，感知不到底层是 SQLite 还是远程 HTTP。
import { all, get, run, transaction, lastId, rekeyDb } from '../db'
import {
  parseRow, nowLocal, todayStr, paidAtOf, nextDueDate, nextStoreCode, nextPaymentNo,
  calcUtility, validateUtilityInput, meterUpdate, syncRoomStatusFor, round2, num
} from '../logic'
import { audit, fail } from './helpers'
import { getPref, setPref, PREF, verifyPin, rotateCredential, isNoPinMode } from '../crypto'

const asId = (v) => (v === undefined || v === null || v === '' ? null : +v)
const like = (v) => `%${String(v ?? '')}%`

async function roomNoOf(id) {
  if (!id) return ''
  const r = await get('SELECT room_no FROM rooms WHERE id=?', [+id])
  return r?.room_no || ''
}

async function storeNameOf(id) {
  if (!id) return ''
  const s = await get('SELECT name FROM stores WHERE id=?', [+id])
  return s?.name || ''
}

async function roomOf(id) {
  return id ? get('SELECT * FROM rooms WHERE id=?', [+id]) : null
}

async function tenantOf(id) {
  return id ? get('SELECT * FROM tenants WHERE id=?', [+id]) : null
}

async function nextNo() {
  const rows = await all("SELECT no FROM payments WHERE no LIKE 'SF%' ORDER BY id DESC LIMIT 200")
  return nextPaymentNo(rows)
}

async function applyMeter(roomId, b, date) {
  if (!roomId) return
  const room = await roomOf(roomId)
  const patch = meterUpdate(b, room, date || todayStr())
  if (!patch) return
  await run('UPDATE rooms SET water_meter=?, electricity_meter=?, meter_date=? WHERE id=?', [
    patch.waterMeter, patch.electricityMeter, patch.meterDate, +roomId
  ])
}

async function syncRoom(roomId) {
  if (!roomId) return
  const [rooms, tenants] = await Promise.all([all('SELECT id,status FROM rooms'), all('SELECT room_id,status FROM tenants')])
  const status = syncRoomStatusFor(+roomId, rooms, tenants)
  if (status) await run('UPDATE rooms SET status=? WHERE id=?', [status, +roomId])
}

// ---------------- 鉴权与本机账号 ----------------
export const authApi = {
  async login() {
    const user = await get('SELECT id, username, name, role, store_id FROM users LIMIT 1')
    return {
      token: 'local-unlocked',
      user: { id: user?.id || 1, username: user?.username || 'local', name: user?.name || '本机用户', role: 'admin', storeId: user?.store_id || 1 }
    }
  },
  async me() {
    const user = await get('SELECT id, username, name, role, store_id, status FROM users LIMIT 1')
    return { id: user?.id || 1, username: user?.username || 'local', name: user?.name || '本机用户', role: 'admin', storeId: user?.store_id || 1, status: 'active' }
  },
  async logout() {
    return { message: '本地单机版无需退出，关闭应用即保持锁定' }
  },
  // 界面上的「修改密码」在本地单机版语义为「修改 PIN」：先校验旧 PIN，再 rekey 数据库
  async changePassword(data = {}) {
    if (await isNoPinMode()) throw fail('免 PIN 模式由设备硬件密钥保护，无需修改 PIN')
    const { oldPassword, newPassword } = data
    if (!oldPassword || !newPassword) throw fail('请输入原 PIN 和新 PIN')
    if (String(newPassword).length < 4) throw fail('新 PIN 至少 4 位')
    await verifyPin(String(oldPassword))
    const newKey = await rotateCredential(String(newPassword))
    await rekeyDb(newKey)
    await audit('system', 'change_pin', { message: '已修改本机 PIN 并重新加密数据库' }, '1', '本机账号')
    return { message: 'PIN 已修改，数据库已重新加密' }
  }
}

export const userApi = {
  async list() {
    const u = await get('SELECT id, username, name, role, store_id, status FROM users LIMIT 1')
    return { list: [parseRow(u)].filter(Boolean), total: 1 }
  },
  async update(id, data = {}) {
    if (data.name !== undefined) {
      await run('UPDATE users SET name=? WHERE id=?', [data.name, +id])
      await setPref(PREF.ownerName, data.name)
    }
    const u = await get('SELECT id, username, name, role, store_id, status FROM users WHERE id=?', [+id])
    await audit('system', 'update', { name: data.name }, id, data.name || '')
    return parseRow(u)
  },
  async create() { throw fail('本地单机版只支持一个账号') },
  async remove() { throw fail('本地单机版不能删除本机账号') },
  async enable() { throw fail('本地单机版无需启用/禁用账号') }
}

// ---------------- 门店 ----------------
export const storeApi = {
  async list(params = {}) {
    const kw = String(params.keyword || '').trim()
    const rows = kw
      ? await all('SELECT * FROM stores WHERE name LIKE ? OR manager LIKE ? OR phone LIKE ? ORDER BY id', [like(kw), like(kw), like(kw)])
      : await all('SELECT * FROM stores ORDER BY id')
    return { list: rows.map(parseRow), total: rows.length }
  },
  async create(data = {}) {
    if (!data.name) throw fail('门店名称必填')
    const allStores = await all('SELECT code FROM stores')
    const code = data.code && String(data.code).trim() ? String(data.code).trim() : nextStoreCode(allStores)
    if (await get('SELECT 1 FROM stores WHERE code=?', [code])) throw fail('门店编号已存在', 409)
    const info = await run(
      'INSERT INTO stores (code,name,address,manager,phone,status,water_price,electricity_price,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [code, data.name, data.address || '', data.manager || '', data.phone || '', data.status || 'active', num(data.waterPrice), num(data.electricityPrice), nowLocal()]
    )
    const row = await get('SELECT * FROM stores WHERE id=?', [lastId(info)])
    await audit('store', 'create', { code, name: data.name }, row.id, data.name)
    return parseRow(row)
  },
  async update(id, data = {}) {
    const cur = await get('SELECT * FROM stores WHERE id=?', [+id])
    if (!cur) throw fail('门店不存在', 404)
    await run(
      'UPDATE stores SET code=?,name=?,address=?,manager=?,phone=?,status=?,water_price=?,electricity_price=? WHERE id=?',
      [data.code ?? cur.code, data.name ?? cur.name, data.address ?? cur.address, data.manager ?? cur.manager,
        data.phone ?? cur.phone, data.status ?? cur.status, data.waterPrice ?? cur.water_price,
        data.electricityPrice ?? cur.electricity_price, +id]
    )
    const row = await get('SELECT * FROM stores WHERE id=?', [+id])
    await audit('store', 'update', { before: { name: cur.name }, after: { name: row.name } }, id, row.name)
    return parseRow(row)
  },
  async remove(id) {
    const rooms = await get('SELECT COUNT(*) c FROM rooms WHERE store_id=?', [+id])
    const tenants = await get('SELECT COUNT(*) c FROM tenants WHERE store_id=?', [+id])
    if (rooms.c || tenants.c) throw fail(`该门店下还有 ${rooms.c} 间房源、${tenants.c} 条租户记录，请先转移或清理后再删除`)
    const cur = await get('SELECT name FROM stores WHERE id=?', [+id])
    await run('DELETE FROM stores WHERE id=?', [+id])
    await audit('store', 'delete', { name: cur?.name || '' }, id, cur?.name || '')
    return true
  }
}

// ---------------- 房源 ----------------
export const roomApi = {
  async list(params = {}) {
    const where = []
    const vals = []
    if (params.storeId) { where.push('store_id=?'); vals.push(+params.storeId) }
    if (params.status) { where.push('status=?'); vals.push(params.status) }
    if (params.keyword) { where.push('room_no LIKE ?'); vals.push(like(params.keyword)) }
    const rows = await all(`SELECT * FROM rooms ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY store_id, room_no`, vals)
    const residents = await all("SELECT room_id, name FROM tenants WHERE status='active' AND room_id IS NOT NULL")
    const map = Object.fromEntries(residents.map((r) => [r.room_id, r.name]))
    return { list: rows.map((r) => ({ ...parseRow(r), resident: map[r.id] || '' })), total: rows.length }
  },
  async create(data = {}) {
    if (!data.storeId || !data.roomNo) throw fail('门店与房号必填')
    const info = await run(
      'INSERT INTO rooms (store_id,room_no,floor,area,type,rent,deposit,status,water_meter,electricity_meter,meter_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [+data.storeId, data.roomNo, num(data.floor), num(data.area), data.type || '', num(data.rent), num(data.deposit),
        data.status || 'empty', num(data.waterMeter), num(data.electricityMeter), data.meterDate || '', nowLocal()]
    )
    const row = await get('SELECT * FROM rooms WHERE id=?', [lastId(info)])
    await audit('room', 'create', { roomNo: data.roomNo }, row.id, data.roomNo)
    return parseRow(row)
  },
  async update(id, data = {}) {
    const cur = await get('SELECT * FROM rooms WHERE id=?', [+id])
    if (!cur) throw fail('房源不存在', 404)
    const nextStore = data.storeId ? +data.storeId : cur.store_id
    if (nextStore !== cur.store_id) {
      const occupied = await get("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1", [+id])
      if (occupied) throw fail('该房间有在住租户，不能转移门店')
    }
    await run(
      'UPDATE rooms SET store_id=?,room_no=?,floor=?,area=?,type=?,rent=?,deposit=?,status=?,water_meter=?,electricity_meter=?,meter_date=? WHERE id=?',
      [nextStore, data.roomNo ?? cur.room_no, data.floor ?? cur.floor, data.area ?? cur.area, data.type ?? cur.type,
        data.rent ?? cur.rent, data.deposit ?? cur.deposit, data.status ?? cur.status,
        data.waterMeter ?? cur.water_meter, data.electricityMeter ?? cur.electricity_meter, data.meterDate ?? cur.meter_date, +id]
    )
    const row = await get('SELECT * FROM rooms WHERE id=?', [+id])
    await audit('room', 'update', { before: { roomNo: cur.room_no }, after: { roomNo: row.room_no } }, id, row.room_no)
    return parseRow(row)
  },
  async remove(id) {
    const occupied = await get("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1", [+id])
    if (occupied) throw fail('该房间有在住租户，请先办理退房再删除')
    const cur = await get('SELECT room_no FROM rooms WHERE id=?', [+id])
    await transaction(async () => {
      await run('UPDATE tenants SET room_id=NULL WHERE room_id=?', [+id])
      await run('DELETE FROM rooms WHERE id=?', [+id])
    })
    await audit('room', 'delete', { roomNo: cur?.room_no || '' }, id, cur?.room_no || '')
    return true
  }
}

// ---------------- 租户 ----------------
export const tenantApi = {
  async list(params = {}) {
    const where = []
    const vals = []
    if (params.storeId) { where.push('store_id=?'); vals.push(+params.storeId) }
    if (params.status) { where.push('status=?'); vals.push(params.status) }
    if (params.keyword) { where.push('(name LIKE ? OR phone LIKE ?)'); vals.push(like(params.keyword), like(params.keyword)) }
    const rows = await all(`SELECT * FROM tenants ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`, vals)
    return { list: rows.map(parseRow), total: rows.length }
  },
  async create(data = {}) {
    if (!data.name) throw fail('姓名必填')
    if (!data.storeId) throw fail('请选择门店')
    if (!data.roomId) throw fail('请选择入住房间')
    const room = await roomOf(+data.roomId)
    if (!room) throw fail('入住房间不存在')
    if (room.store_id !== +data.storeId) throw fail('所选房间不属于该门店')
    const reading = (v, fallback) => (v === undefined || v === null || v === '' ? num(fallback) : Number(v))
    const water = reading(data.waterReading, room.water_meter)
    const electricity = reading(data.electricityReading, room.electricity_meter)
    if (!Number.isFinite(water) || water < 0 || !Number.isFinite(electricity) || electricity < 0) {
      throw fail('入住水电表读数须为不小于 0 的数字')
    }
    const meterDate = data.checkInDate || todayStr()
    const remark = data.firstPaymentRemark !== undefined ? String(data.firstPaymentRemark || '').trim() : '入住首期房租'
    if (data.status !== 'left') {
      const occupied = await get("SELECT 1 FROM tenants WHERE room_id=? AND status='active' LIMIT 1", [+data.roomId])
      if (occupied) throw fail('该房间已有在住租户，不能重复入住')
    }
    let newId = 0
    let firstPayNo = ''
    await transaction(async () => {
      const info = await run(
        `INSERT INTO tenants (name,phone,id_card,store_id,room_id,check_in_date,contract_end,rent_due_date,
          checkin_water_reading,checkin_electricity_reading,checkin_meter_date,deposit,rent,status,attachments,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [data.name, data.phone || '', data.idCard || '', +data.storeId, +data.roomId, data.checkInDate || '',
          data.contractEnd || '', data.rentDueDate || '', water, electricity, meterDate,
          num(data.deposit), num(data.rent), data.status || 'active', JSON.stringify(data.attachments || {}), nowLocal()]
      )
      newId = lastId(info)
      await syncRoom(+data.roomId)
      if ((data.status || 'active') !== 'left') {
        await applyMeter(+data.roomId, {
          waterMode: 'meter', electricityMode: 'meter', waterReading: water, electricityReading: electricity
        }, meterDate)
      }
      const rentAmount = num(data.rent)
      if (rentAmount > 0) {
        firstPayNo = await nextNo()
        await run(
          `INSERT INTO payments (no,tenant_id,tenant_name,store_id,room_no,amount,paid_at,remark,rent_amount,rent_old_due,rent_new_due,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [firstPayNo, newId, data.name, +data.storeId, room.room_no, rentAmount, nowLocal(), remark,
            rentAmount, data.checkInDate || '', data.rentDueDate || '', nowLocal()]
        )
      }
    })
    await audit('tenant', 'create', {
      firstPaymentNo: firstPayNo, firstRentAmount: num(data.rent), firstPaymentRemark: remark,
      checkinWaterReading: water, checkinElectricityReading: electricity, checkinMeterDate: meterDate,
      tenantName: data.name, roomNo: room.room_no
    }, newId, data.name)
    return parseRow(await tenantOf(newId))
  },
  async update(id, data = {}) {
    const cur = await tenantOf(id)
    if (!cur) throw fail('租户不存在', 404)
    const newRoom = data.roomId !== undefined ? asId(data.roomId) : cur.room_id
    const newStatus = data.status !== undefined ? data.status : cur.status
    const nextStore = data.storeId ? +data.storeId : cur.store_id
    if (nextStore !== cur.store_id) throw fail('不支持跨门店转移租户，请在目标门店重新办理入住')
    if (newRoom && newStatus !== 'left') {
      const r = await roomOf(newRoom)
      if (!r) throw fail('所选房间不存在')
      if (r.store_id !== nextStore) throw fail('所选房间不属于该门店')
      const occupied = await get("SELECT 1 FROM tenants WHERE room_id=? AND status='active' AND id!=? LIMIT 1", [newRoom, +id])
      if (occupied) throw fail('该房间已有在住租户，不能重复入住')
    }
    const checkoutDate = newStatus === 'left' ? (cur.status !== 'left' ? nowLocal() : (cur.check_out_date || nowLocal())) : ''
    const attachments = data.attachments !== undefined ? JSON.stringify(data.attachments) : cur.attachments
    await transaction(async () => {
      await run(
        `UPDATE tenants SET name=?,phone=?,id_card=?,store_id=?,room_id=?,check_in_date=?,contract_end=?,rent_due_date=?,
          deposit=?,rent=?,status=?,attachments=?,check_out_date=? WHERE id=?`,
        [data.name ?? cur.name, data.phone ?? cur.phone, data.idCard ?? cur.id_card, nextStore, newRoom,
          data.checkInDate ?? cur.check_in_date, data.contractEnd ?? cur.contract_end,
          data.rentDueDate ?? cur.rent_due_date, data.deposit !== undefined ? num(data.deposit) : cur.deposit,
          data.rent !== undefined ? num(data.rent) : cur.rent, newStatus, attachments, checkoutDate, +id]
      )
      await syncRoom(cur.room_id)
      if (newRoom && newRoom !== cur.room_id) await syncRoom(newRoom)
    })
    await audit('tenant', 'update', {
      before: { name: cur.name, rentDueDate: cur.rent_due_date, status: cur.status },
      after: { name: data.name ?? cur.name, rentDueDate: data.rentDueDate ?? cur.rent_due_date, status: newStatus }
    }, id, data.name ?? cur.name)
    return parseRow(await tenantOf(id))
  },
  async remove(id) {
    const cur = await tenantOf(id)
    if (!cur) throw fail('租户不存在', 404)
    await transaction(async () => {
      await run('DELETE FROM tenants WHERE id=?', [+id])
      await syncRoom(cur.room_id)
    })
    await audit('tenant', 'delete', { name: cur.name, roomNo: await roomNoOf(cur.room_id) }, id, cur.name)
    return true
  },
  async updateDueDate(id, rentDueDate) {
    if (!rentDueDate) throw fail('请选择日期')
    const cur = await tenantOf(id)
    if (!cur) throw fail('租户不存在', 404)
    await run('UPDATE tenants SET rent_due_date=? WHERE id=?', [rentDueDate, +id])
    await audit('tenant', 'update_due_date', {
      tenantName: cur.name, before: { rentDueDate: cur.rent_due_date || '' }, after: { rentDueDate }
    }, id, cur.name)
    return parseRow(await tenantOf(id))
  },
  async collect(id, data = {}) {
    const t = await tenantOf(id)
    if (!t) throw fail('租户不存在', 404)
    if (!data.newDue) throw fail('请选择房租延期日')
    const room = await roomOf(t.room_id)
    const store = await get('SELECT * FROM stores WHERE id=?', [t.store_id])
    const error = validateUtilityInput(data, room)
    if (error) throw fail(error)
    const rentAmount = num(data.rentAmount ?? data.amount)
    const u = calcUtility(data, room, store)
    const total = round2(rentAmount + u.waterFee + u.electricityFee)
    if (!total || total <= 0) throw fail('请输入收取金额')
    const no = await nextNo()
    const paidAt = paidAtOf(data.paidAt)
    await transaction(async () => {
      await run(
        `INSERT INTO payments (no,tenant_id,tenant_name,store_id,room_no,amount,paid_at,remark,rent_amount,
          utility_mode,water_mode,electricity_mode,rent_old_due,rent_new_due,
          water_reading,water_usage,water_price,water_fee,electricity_reading,electricity_usage,electricity_price,electricity_fee,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [no, t.id, t.name, t.store_id, room?.room_no || '', total, paidAt, data.remark || '', rentAmount,
          u.utilityMode, u.waterMode, u.electricityMode, t.rent_due_date || '', data.newDue,
          u.waterReading, u.waterUsage, u.waterPrice, u.waterFee,
          u.electricityReading, u.electricityUsage, u.electricityPrice, u.electricityFee, nowLocal()]
      )
      await run('UPDATE tenants SET rent_due_date=? WHERE id=?', [data.newDue, +id])
      await applyMeter(t.room_id, data, data.paidAt || todayStr())
    })
    await audit('tenant', 'collect', {
      paymentNo: no, amount: total, tenantName: t.name, roomNo: room?.room_no || '',
      before: { rentDueDate: t.rent_due_date || '' }, after: { rentDueDate: data.newDue },
      waterMode: u.waterMode, electricityMode: u.electricityMode
    }, id, t.name)
    return parseRow(await tenantOf(id))
  },
  async checkout(id) {
    const t = await tenantOf(id)
    if (!t) throw fail('租户不存在', 404)
    const outAt = nowLocal()
    await transaction(async () => {
      await run("UPDATE tenants SET status='left', check_out_date=? WHERE id=?", [outAt, +id])
      if (t.room_id) await run("UPDATE rooms SET status='cleaning' WHERE id=?", [t.room_id])
    })
    await audit('tenant', 'checkout', {
      tenantName: t.name, roomNo: await roomNoOf(t.room_id), checkOutDate: outAt
    }, id, t.name)
    return parseRow(await tenantOf(id))
  }
}

// ---------------- 收款 ----------------
export const paymentApi = {
  async list(params = {}) {
    const where = []
    const vals = []
    if (params.storeId) { where.push('p.store_id=?'); vals.push(+params.storeId) }
    if (params.month) { where.push('(substr(p.paid_at,1,7)=? OR substr(p.created_at,1,7)=?)'); vals.push(params.month, params.month) }
    if (params.keyword) { where.push('(p.tenant_name LIKE ? OR p.room_no LIKE ? OR p.no LIKE ?)'); vals.push(like(params.keyword), like(params.keyword), like(params.keyword)) }
    const rows = await all(
      `SELECT p.*, s.name AS store_name FROM payments p LEFT JOIN stores s ON s.id=p.store_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.id DESC`,
      vals
    )
    return { list: rows.map(parseRow), total: rows.length }
  },
  async create(data = {}) {
    let roomId = asId(data.roomId)
    const tenant = await tenantOf(asId(data.tenantId))
    if (!roomId && tenant) roomId = tenant.room_id
    const room = await roomOf(roomId)
    const store = await get('SELECT * FROM stores WHERE id=?', [asId(data.storeId) || tenant?.store_id || null])
    const error = validateUtilityInput(data, room)
    if (error) throw fail(error)
    if ((data.waterMode || data.electricityMode || data.utilityMode) && !tenant) throw fail('水电费收款请选择有效租户')
    const rentAmount = num(data.rentAmount ?? data.amount)
    const u = calcUtility(data, room, store)
    const total = round2(rentAmount + u.waterFee + u.electricityFee)
    if (!total || total <= 0) throw fail('请输入收取金额')
    const no = await nextNo()
    const paidAt = paidAtOf(data.paidAt)
    let newId = 0
    await transaction(async () => {
      const info = await run(
        `INSERT INTO payments (no,tenant_id,tenant_name,store_id,room_no,amount,paid_at,remark,rent_amount,
          utility_mode,water_mode,electricity_mode,rent_old_due,rent_new_due,
          water_reading,water_usage,water_price,water_fee,electricity_reading,electricity_usage,electricity_price,electricity_fee,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [no, data.tenantId || null, data.tenantName || '', data.storeId || null, data.roomNo || '', total, paidAt,
          data.remark || '', rentAmount, u.utilityMode, u.waterMode, u.electricityMode,
          data.rentOldDue || '', data.rentNewDue || '',
          u.waterReading, u.waterUsage, u.waterPrice, u.waterFee,
          u.electricityReading, u.electricityUsage, u.electricityPrice, u.electricityFee, nowLocal()]
      )
      newId = lastId(info)
      await applyMeter(roomId, data, data.paidAt || todayStr())
    })
    await audit('payment', 'create', {
      paymentNo: no, amount: total, tenantName: data.tenantName || '', roomNo: data.roomNo || '',
      waterMode: u.waterMode, electricityMode: u.electricityMode
    }, newId, no)
    const row = await get('SELECT * FROM payments WHERE id=?', [newId])
    return parseRow(row)
  },
  async remove(id) {
    const cur = await get('SELECT no,tenant_name,room_no,amount FROM payments WHERE id=?', [+id])
    if (!cur) throw fail('收款记录不存在', 404)
    await run('DELETE FROM payments WHERE id=?', [+id])
    await audit('payment', 'delete', {
      paymentNo: cur.no, amount: cur.amount, tenantName: cur.tenant_name,
      notice: '删除收款记录不会回滚水电表读数'
    }, id, cur.no)
    return true
  }
}

// ---------------- 提醒 ----------------
export const reminderApi = {
  async list(params = {}) {
    const rows = params.status
      ? await all('SELECT * FROM reminders WHERE status=? ORDER BY id DESC', [params.status])
      : await all('SELECT * FROM reminders ORDER BY id DESC')
    return { list: rows.map(parseRow), total: rows.length }
  },
  async send(data = {}) {
    const tenant = data.tenantId ? await tenantOf(+data.tenantId) : null
    const targetStore = tenant ? tenant.store_id : (data.storeId || null)
    const since = nowLocal(new Date(Date.now() - 60 * 1000))
    const dup = await get(
      `SELECT * FROM reminders WHERE tenant_id IS ? AND type=? AND content=? AND status='unread' AND created_at>=? ORDER BY id DESC LIMIT 1`,
      [data.tenantId || null, data.type || '', data.content || '', since]
    )
    if (dup) return parseRow(dup)
    const info = await run(
      'INSERT INTO reminders (tenant_id,tenant_name,store_id,store_name,room_no,type,content,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [data.tenantId || null, data.tenantName || '', targetStore, data.storeName || '', data.roomNo || '',
        data.type || '', data.content || '', 'unread', nowLocal()]
    )
    await audit('reminder', 'create', { tenantName: data.tenantName || '', content: data.content || '' }, lastId(info), data.tenantName || '')
    return parseRow(await get('SELECT * FROM reminders WHERE id=?', [lastId(info)]))
  },
  async markRead(id) {
    await run("UPDATE reminders SET status='read' WHERE id=?", [+id])
    return parseRow(await get('SELECT * FROM reminders WHERE id=?', [+id]))
  },
  async remove(id) {
    await run('DELETE FROM reminders WHERE id=?', [+id])
    return true
  },
  async unreadCount() {
    const r = await get("SELECT COUNT(*) c FROM reminders WHERE status='unread'")
    return { count: r?.c || 0 }
  }
}

// ---------------- 工作台 ----------------
export const dashboardApi = {
  async summary() {
    const [stores, rooms, tenants] = await Promise.all([
      all('SELECT * FROM stores'), all('SELECT * FROM rooms'), all('SELECT * FROM tenants')
    ])
    const today = new Date(`${todayStr()}T00:00:00`)
    const diffDays = (d) => {
      if (!d) return null
      const x = new Date(d)
      return isNaN(x.getTime()) ? null : (x - today) / 86400000
    }
    const storeMap = Object.fromEntries(stores.map((s) => [s.id, s]))
    const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r]))
    const active = tenants.filter((t) => t.status === 'active')
    const rentDueList = active
      .filter((t) => t.rent_due_date)
      .map((t) => {
        const room = roomMap[t.room_id]
        const store = storeMap[t.store_id]
        return {
          id: t.id, name: t.name, checkInDate: t.check_in_date, storeId: t.store_id,
          storeName: store?.name || '-', roomId: t.room_id ?? null, roomNo: room?.room_no || '-',
          rentDueDate: t.rent_due_date, rent: room ? num(room.rent) : 0,
          waterMeter: room ? num(room.water_meter) : 0, electricityMeter: room ? num(room.electricity_meter) : 0,
          meterDate: room?.meter_date || '', waterPrice: store ? num(store.water_price) : 0,
          electricityPrice: store ? num(store.electricity_price) : 0
        }
      })
      .sort((a, b) => new Date(a.rentDueDate) - new Date(b.rentDueDate))
    const inRange = (d) => { const x = diffDays(d); return x !== null && x >= 0 && x <= 7 }
    return {
      storeCount: stores.length,
      roomCount: rooms.length,
      rented: rooms.filter((r) => r.status === 'rented').length,
      empty: rooms.filter((r) => r.status === 'empty').length,
      tenantCount: active.length,
      expiringSoon: tenants.filter((t) => inRange(t.contract_end)).length,
      rentDueSoon: active.filter((t) => inRange(t.rent_due_date)).length,
      rentDueList
    }
  }
}

// ---------------- 操作日志 ----------------
const MODULES = {
  auth: '登录鉴权', tenant: '租户管理', room: '房源管理', store: '门店管理', payment: '收款账单',
  reminder: '提醒中心', system: '系统设置', audit: '操作日志', other: '其他'
}
const ACTION_LABELS = {
  login: '登录', create: '新增', update: '编辑', delete: '删除', collect: '收款',
  checkout: '退房', update_due_date: '修改到期日', change_pin: '修改 PIN'
}

function decodeAudit(row) {
  const o = parseRow(row)
  try { o.detail = o.detail ? JSON.parse(o.detail) : {} } catch { o.detail = { raw: o.detail } }
  o.moduleLabel = MODULES[o.module] || o.module
  o.actionLabel = ACTION_LABELS[o.action] || o.action
  return o
}

export const auditApi = {
  async meta() {
    const [total, today, failed, actors] = await Promise.all([
      get('SELECT COUNT(*) c FROM audit_logs'),
      get('SELECT COUNT(*) c FROM audit_logs WHERE substr(ts,1,10)=?', [todayStr()]),
      get("SELECT COUNT(*) c FROM audit_logs WHERE status='fail'"),
      get('SELECT COUNT(DISTINCT actor_id) c FROM audit_logs WHERE actor_id IS NOT NULL')
    ])
    const first = await get('SELECT ts FROM audit_logs ORDER BY id ASC LIMIT 1')
    return {
      since: first?.ts || nowLocal(),
      retentionDays: 0,
      logReads: true,
      modules: Object.entries(MODULES).map(([value, label]) => ({ value, label })),
      actions: Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label })),
      stats: { total: total.c, today: today.c, failed: failed.c, actors: actors.c }
    }
  },
  async list(params = {}) {
    const where = []
    const vals = []
    for (const [k, col] of Object.entries({
      module: 'module', action: 'action', actorId: 'actor_id', status: 'status', targetId: 'target_id'
    })) {
      if (params[k] !== undefined && params[k] !== '') { where.push(`${col}=?`); vals.push(params[k]) }
    }
    if (params.dateFrom) { where.push('substr(ts,1,10)>=?'); vals.push(params.dateFrom) }
    if (params.dateTo) { where.push('substr(ts,1,10)<=?'); vals.push(params.dateTo) }
    if (params.keyword) { where.push('(target_label LIKE ? OR actor_name LIKE ? OR path LIKE ? OR detail LIKE ?)'); vals.push(like(params.keyword), like(params.keyword), like(params.keyword), like(params.keyword)) }
    const clause = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const totalRow = await get(`SELECT COUNT(*) c FROM audit_logs ${clause}`, vals)
    const page = Math.max(1, Number(params.page) || 1)
    const size = Math.min(50000, Math.max(1, Number(params.pageSize) || 20))
    const rows = await all(`SELECT * FROM audit_logs ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`, [...vals, size, (page - 1) * size])
    return { list: rows.map(decodeAudit), total: totalRow.c, page, pageSize: size }
  },
  async exportCsv(params = {}) {
    const { list } = await this.list({ ...params, page: 1, pageSize: 50000 })
    const cell = (v) => {
      let s = v === null || v === undefined ? '' : String(v)
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
      return '"' + s.replace(/"/g, '""') + '"'
    }
    const head = ['时间', '操作人', '角色', '模块', '动作', '对象', '状态', '明细']
    const body = list.map((r) => [r.ts, r.actorName, r.actorRole, r.moduleLabel, r.actionLabel, r.targetLabel, r.status, JSON.stringify(r.detail)].map(cell).join(','))
    const csv = '\ufeff' + [head.map(cell).join(','), ...body].join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = `操作日志-${todayStr()}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
    await audit('audit', 'export', { rows: list.length }, '', '操作日志')
    return true
  }
}
