// 纯业务计算函数：从 server/src/lib/helpers.js 与 utility.js 移植，保持口径一致。
// 这一层不碰数据库，传入 room / store 对象，便于离线单测。

export const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

function toCamel(key) {
  return key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
}

export function parseRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row
  const out = {}
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v
  if (out.attachments && typeof out.attachments === 'string') {
    try { out.attachments = JSON.parse(out.attachments) } catch { out.attachments = {} }
  }
  return out
}

function shanghaiParts(d = new Date()) {
  const sh = new Date(d.getTime() + 8 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return {
    y: sh.getUTCFullYear(),
    m: p(sh.getUTCMonth() + 1),
    d: p(sh.getUTCDate()),
    hh: p(sh.getUTCHours()),
    mm: p(sh.getUTCMinutes()),
    ss: p(sh.getUTCSeconds())
  }
}

export function todayStr() {
  const { y, m, d } = shanghaiParts()
  return `${y}-${m}-${d}`
}

export function nowHms() {
  const { hh, mm, ss } = shanghaiParts()
  return `${hh}:${mm}:${ss}`
}

export function nowLocal(at = new Date()) {
  const { y, m, d, hh, mm, ss } = shanghaiParts(at)
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`
}

function addMonths(dateStr, months = 1) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''))
  if (!m) return ''
  const day = Number(m[3])
  const total = Number(m[1]) * 12 + Number(m[2]) - 1 + months
  const y = Math.floor(total / 12)
  const mo = (total % 12) + 1
  const lastDay = new Date(y, mo, 0).getDate()
  const p = (n) => String(n).padStart(2, '0')
  return `${y}-${p(mo)}-${p(Math.min(day, lastDay))}`
}

export function nextDueDate(oldDue, today = todayStr()) {
  return addMonths(oldDue ? String(oldDue).slice(0, 10) : String(today).slice(0, 10), 1)
}

export function paidAtOf(value) {
  const date = value || todayStr()
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date) ? date : `${date} ${nowHms()}`
}

export function nextStoreCode(rows) {
  let max = 0
  for (const r of rows) {
    const n = parseInt(r.code || '0', 10)
    if (n > max) max = n
  }
  return String(max + 1).padStart(6, '0')
}

export function nextPaymentNo(rows) {
  let seq = 0
  for (const r of rows) {
    if (!String(r.no || '').startsWith('SF')) continue
    const n = parseInt(String(r.no).slice(2), 10) || 0
    if (n > seq) seq = n
  }
  return `SF${String(seq + 1).padStart(6, '0')}`
}

function calcOne(prefix, mode, b, room, store) {
  const empty = { mode: '', reading: 0, usage: 0, price: 0, fee: 0 }
  if (!mode || mode === 'none') return empty
  const readingKey = `${prefix}Reading`
  const priceKey = `${prefix}Price`
  const feeKey = `${prefix}Fee`
  if (mode === 'flat') return { mode: 'flat', reading: 0, usage: 0, price: 0, fee: num(b[feeKey]) }

  const last = num(prefix === 'water' ? room?.water_meter : room?.electricity_meter)
  const newReading = Number(b[readingKey])
  const usage = Number.isFinite(newReading) ? Math.max(0, newReading - last) : 0
  let price = Number(b[priceKey])
  if (!Number.isFinite(price) || price <= 0) {
    price = num(prefix === 'water' ? store?.water_price : store?.electricity_price)
  }
  return {
    mode: 'meter',
    reading: Number.isFinite(newReading) ? newReading : 0,
    usage,
    price,
    fee: round2(usage * price)
  }
}

export function calcUtility(b = {}, room = null, store = null) {
  const storeId = room?.store_id ?? b.storeId ?? null
  const w = calcOne('water', b.waterMode || '', b, room, store)
  const e = calcOne('electricity', b.electricityMode || '', b, room, store)
  if (!b.waterMode && !b.electricityMode && b.utilityMode) {
    const lw = calcOne('water', b.utilityMode, b, room, store)
    const le = calcOne('electricity', b.utilityMode, b, room, store)
    return {
      waterMode: lw.mode, waterReading: lw.reading, waterUsage: lw.usage, waterPrice: lw.price, waterFee: lw.fee,
      electricityMode: le.mode, electricityReading: le.reading, electricityUsage: le.usage, electricityPrice: le.price, electricityFee: le.fee,
      utilityMode: lw.mode || le.mode || ''
    }
  }
  return {
    utilityMode: w.mode || e.mode || '',
    waterMode: w.mode, waterReading: w.reading, waterUsage: w.usage, waterPrice: w.price, waterFee: w.fee,
    electricityMode: e.mode, electricityReading: e.reading, electricityUsage: e.usage, electricityPrice: e.price, electricityFee: e.fee
  }
}

export function validateUtilityInput(b = {}, room = null) {
  const legacyMode = !b.waterMode && !b.electricityMode ? (b.utilityMode || '') : ''
  const items = [
    { mode: b.waterMode || legacyMode, reading: b.waterReading, fee: b.waterFee, last: room?.water_meter, label: '水表' },
    { mode: b.electricityMode || legacyMode, reading: b.electricityReading, fee: b.electricityFee, last: room?.electricity_meter, label: '电表' }
  ]
  for (const item of items) {
    if (!['', 'none', 'meter', 'flat'].includes(item.mode || '')) return `${item.label}计费方式无效`
    if (item.mode === 'meter') {
      if (!room) return `按抄表收取${item.label}费时必须关联有效房间`
      if (item.reading === undefined || item.reading === null || item.reading === '') return `请输入本次${item.label}读数`
      const reading = Number(item.reading)
      if (!Number.isFinite(reading) || reading < 0) return `${item.label}读数须为不小于 0 的数字`
      if (reading < (Number(item.last) || 0)) return `本次${item.label}读数不能小于上次读数 ${Number(item.last) || 0}`
    }
    if (item.mode === 'flat') {
      const fee = item.fee === undefined || item.fee === null || item.fee === '' ? 0 : Number(item.fee)
      if (!Number.isFinite(fee) || fee < 0) return `${item.label}包月费用须为不小于 0 的数字`
    }
  }
  return ''
}

// 返回更新后的房间读数三元组，由调用方写库
export function meterUpdate(b = {}, room = null, date = todayStr()) {
  if (!room) return null
  const wMeter = b.waterMode === 'meter'
  const eMeter = b.electricityMode === 'meter'
  if (!wMeter && !eMeter) return null
  const newW = Number(b.waterReading)
  const newE = Number(b.electricityReading)
  return {
    waterMeter: wMeter && Number.isFinite(newW) ? newW : num(room.water_meter),
    electricityMeter: eMeter && Number.isFinite(newE) ? newE : num(room.electricity_meter),
    meterDate: date || room.meter_date || ''
  }
}

export function syncRoomStatusFor(roomId, rooms, tenants) {
  if (!roomId) return null
  const room = rooms.find((r) => r.id === +roomId)
  if (!room) return null
  const occupied = tenants.some((t) => t.status === 'active' && t.room_id === +roomId)
  if (occupied) return 'rented'
  return room.status === 'rented' ? 'empty' : null
}
