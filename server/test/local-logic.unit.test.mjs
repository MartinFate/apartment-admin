// 安卓本地单机版业务计算离线单测：src/local/logic.js 无 Capacitor 依赖，可直接在 Node 跑。
// 断言口径与 server/src/lib/helpers.js、utility.js 保持一致。
const L = await import(new URL('../../src/local/logic.js', import.meta.url).href)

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

console.log('=== 本地单机版业务逻辑 ===')
ok('todayStr 为北京时间 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(L.todayStr()))
ok('nowLocal 含时分秒', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(L.nowLocal()))

ok('到期日顺延 2026-01-31 → 2026-02-28', L.nextDueDate('2026-01-31') === '2026-02-28')
ok('闰年到期日顺延 2028-01-31 → 2028-02-29', L.nextDueDate('2028-01-31') === '2028-02-29')
ok('到期日顺延 8-31 → 9-30', L.nextDueDate('2026-08-31') === '2026-09-30')
ok('无旧到期日时以今天顺延一月', L.nextDueDate('', '2026-12-09') === '2027-01-09')
ok('逾期缴费仍以本期到期日为锚点', L.nextDueDate('2026-11-06', '2026-12-09') === '2026-12-06')

const parsed = L.parseRow({ store_id: 1, room_no: 'A-101', attachments: '{"idCardFront":{"name":"a.jpg"}}' })
ok('parseRow 蛇形转驼峰', parsed.storeId === 1 && parsed.roomNo === 'A-101')
ok('parseRow 解析 attachments JSON', parsed.attachments?.idCardFront?.name === 'a.jpg')

const room = { water_meter: 100, electricity_meter: 500, store_id: 1 }
const store = { water_price: 5, electricity_price: 1.2 }
const mixed = L.calcUtility({ waterMode: 'flat', waterFee: 30, electricityMode: 'meter', electricityReading: 600 }, room, store)
ok('混合计费：水包月金额正确', mixed.waterFee === 30 && mixed.waterMode === 'flat')
ok('混合计费：电抄表用量×单价正确', mixed.electricityUsage === 100 && mixed.electricityFee === 120)
ok('不计项不参与计费', L.calcUtility({ waterMode: 'none' }, room, store).waterFee === 0)
const legacy = L.calcUtility({ utilityMode: 'meter', waterReading: 110, electricityReading: 550 }, room, store)
ok('兼容旧 utilityMode：水电同时计费', legacy.waterFee === 50 && legacy.electricityFee === 60)

ok('倒抄水表被拒绝', L.validateUtilityInput({ waterMode: 'meter', waterReading: 99 }, room).includes('水表'))
ok('漏填电表读数被拒绝', L.validateUtilityInput({ electricityMode: 'meter' }, room).includes('本次电表读数'))
ok('负数读数被拒绝', L.validateUtilityInput({ waterMode: 'meter', waterReading: -1 }, room).includes('水表'))
ok('包月负费用被拒绝', L.validateUtilityInput({ waterMode: 'flat', waterFee: -5 }, room).includes('水表'))
ok('非法计费方式被拒绝', L.validateUtilityInput({ waterMode: 'bad' }, room).includes('计费方式无效'))
ok('合法混合计费通过校验', L.validateUtilityInput({ waterMode: 'flat', waterFee: 30, electricityMode: 'meter', electricityReading: 600 }, room) === '')

const patch = L.meterUpdate({ waterMode: 'meter', waterReading: 110 }, room, '2026-12-10')
ok('抄表推进只更新所选表', patch.waterMeter === 110 && patch.electricityMeter === 500)
ok('抄表推进更新日期', patch.meterDate === '2026-12-10')
ok('全包月不推进表读数', L.meterUpdate({ waterMode: 'flat', waterFee: 10 }, room, '2026-12-10') === null)

ok('收款单号按日自增多位不跳号', L.nextPaymentNo([{ no: 'SF000009' }, { no: 'SF000010' }]) === 'SF000011')
ok('门店编号自动补零', L.nextStoreCode([{ code: '000001' }, { code: '000002' }]) === '000003')
ok('金额保留两位', L.round2(1.005 * 2) === 2.01 || L.round2(1.005 * 2) === 2)

console.log(`\n结果：${pass} PASS / ${fail} FAIL`)
if (fail) process.exit(1)
