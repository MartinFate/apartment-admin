// 房租到期日 + 水电费离线单测：验证「逾期缴费不改变每月固定到期日」及抄表计费/输入校验。
// 前后端两份 nextDueDate 必须保持同一口径；后端 helpers.js 用模块钩子桩掉 db.js。
// 运行：node server/test/date.unit.test.mjs
import { registerHooks } from 'node:module'

const STUB = `
globalThis.__utilityRoom = { id: 1, store_id: 1, water_meter: 100, electricity_meter: 200, meter_date: '2026-11-01' };
export default {
  prepare: (sql) => ({
    run: (...args) => {
      if (sql.includes('UPDATE rooms SET water_meter')) {
        globalThis.__utilityRoom.water_meter = args[0];
        globalThis.__utilityRoom.electricity_meter = args[1];
        globalThis.__utilityRoom.meter_date = args[2];
      }
      return {};
    },
    get: () => {
      if (sql.includes('FROM rooms')) return globalThis.__utilityRoom;
      if (sql.includes('water_price')) return { p: 5 };
      if (sql.includes('electricity_price')) return { p: 1 };
      return undefined;
    },
    all: () => []
  })
}
`
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.endsWith('db.js')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(STUB), shortCircuit: true }
    }
    return next(spec, ctx)
  }
})

const fe = await import(new URL('../../src/utils/date.js', import.meta.url).href)
const be = await import(new URL('../src/lib/helpers.js', import.meta.url).href)
const utility = await import(new URL('../src/lib/utility.js', import.meta.url).href)

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) {
    pass += 1
    console.log('PASS', name)
  } else {
    fail += 1
    console.error('FAIL', name, extra)
  }
}

// ---- 核心回归：11-06 到期、11-09 才缴，仍应顺延到 12-06 ----
for (const [label, fn] of [['前端', fe.nextDueDate], ['后端', be.nextDueDate]]) {
  ok(`${label}：逾期 3 天缴费仍保持每月 6 号锚点`,
    fn('2026-11-06', '2026-11-09') === '2026-12-06', fn('2026-11-06', '2026-11-09'))
  ok(`${label}：当天缴费保持锚点`,
    fn('2026-11-06', '2026-11-06') === '2026-12-06')
  ok(`${label}：提前缴费保持锚点`,
    fn('2026-11-06', '2026-11-01') === '2026-12-06')
  ok(`${label}：跨年保持锚点`,
    fn('2026-12-06', '2026-12-20') === '2027-01-06')
  ok(`${label}：无到期日（首次收款）以今天为基准`,
    fn('', '2026-11-09') === '2026-12-09')
  ok(`${label}：到期日为 null 以今天为基准`,
    fn(null, '2026-11-09') === '2026-12-09')
  ok(`${label}：逾期超过一期不自动补期，交管理员手改`,
    fn('2026-09-06', '2026-11-09') === '2026-10-06')
}

// ---- addMonths 月末夹取（前端纯函数）----
ok('1/31 +1 → 2/28（2026 平年）', fe.addMonths('2026-01-31', 1) === '2026-02-28')
ok('1/31 +1 → 2/29（2028 闰年）', fe.addMonths('2028-01-31', 1) === '2028-02-29')
ok('12/31 跨年 → 次年 1/31', fe.addMonths('2026-12-31', 1) === '2027-01-31')
ok('负数月：3/31 -1 → 2/28', fe.addMonths('2026-03-31', -1) === '2026-02-28')
ok('带时分秒只取前 10 位', fe.addMonths('2026-11-06 08:30:00', 1) === '2026-12-06')
ok('非法日期返回空串', fe.addMonths('', 1) === '' && fe.addMonths('not-a-date', 1) === '')
ok('daysInMonth：2026-02=28 / 2028-02=29',
  fe.daysInMonth(2026, 2) === 28 && fe.daysInMonth(2028, 2) === 29)

// ---- 水电费：计费明细、输入校验、只推进所选表 ----
function resetRoom() {
  Object.assign(globalThis.__utilityRoom, {
    water_meter: 100,
    electricity_meter: 200,
    meter_date: '2026-11-01'
  })
}
const meterPayload = {
  waterMode: 'meter', waterReading: 120,
  electricityMode: 'meter', electricityReading: 260
}
ok('抄表输入：合法读数通过', utility.validateUtilityInput(meterPayload, 1) === '')
ok('抄表输入：漏填读数被拒绝',
  /请输入/.test(utility.validateUtilityInput({ ...meterPayload, waterReading: null }, 1)))
ok('抄表输入：倒抄读数被拒绝',
  /不能小于/.test(utility.validateUtilityInput({ ...meterPayload, electricityReading: 199 }, 1)))
ok('抄表输入：非法计费方式被拒绝',
  /计费方式无效/.test(utility.validateUtilityInput({ ...meterPayload, waterMode: 'wrong' }, 1)))
ok('包月输入：负数费用被拒绝',
  /包月费用/.test(utility.validateUtilityInput({ waterMode: 'flat', waterFee: -1, electricityMode: '' }, 1)))
resetRoom()
const calc = utility.calcUtility(meterPayload, 1)
ok('抄表计费：用量与门店单价相乘（水 ¥100 / 电 ¥60）',
  calc.waterUsage === 20 && calc.electricityUsage === 60 && calc.waterFee === 100 && calc.electricityFee === 60)
resetRoom()
const mixed = utility.calcUtility({ waterMode: 'flat', waterFee: 30, electricityMode: 'meter', electricityReading: 260 }, 1)
ok('混合计费：水包月与电抄表互不影响',
  mixed.waterMode === 'flat' && mixed.waterFee === 30 && mixed.electricityMode === 'meter' && mixed.electricityFee === 60)
resetRoom()
utility.applyMeterReadings(1, { waterMode: 'meter', waterReading: 150, electricityMode: 'flat' }, '2026-12-09')
ok('收款后只推进抄表项（水 150 / 电保持 200）',
  globalThis.__utilityRoom.water_meter === 150 && globalThis.__utilityRoom.electricity_meter === 200 && globalThis.__utilityRoom.meter_date === '2026-12-09')
utility.applyMeterReadings(1, { waterMode: '', electricityMode: '' }, '2026-12-10')
ok('包月收款不改写表读数与抄表日期', globalThis.__utilityRoom.meter_date === '2026-12-09')
resetRoom()
ok('旧 utilityMode：合法读数通过',
  utility.validateUtilityInput({ utilityMode: 'meter', waterReading: 120, electricityReading: 260 }, 1) === '')
ok('旧 utilityMode：倒抄读数同样被拒绝',
  /不能小于/.test(utility.validateUtilityInput({ utilityMode: 'meter', waterReading: 99, electricityReading: 260 }, 1)))

console.log(`\n结果：${pass} PASS / ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
