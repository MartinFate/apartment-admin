// 门店级数据隔离离线单测：零依赖，直接加载真实 storeScope.js。
// 运行：node server/test/storeScope.unit.test.mjs
import { getScope, allowStore, applyStoreFilter, denyIfOutOfScope } from '../src/lib/storeScope.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('PASS', name) }
  else { fail += 1; console.log('FAIL', name, extra) }
}

// ---- getScope ----
ok('admin 跨全店（storeId 为空也视为 all）',
  (() => { const s = getScope({ role: 'admin', storeId: null }); return s.all === true && s.storeId === null })())
ok('admin 即使绑定了门店仍是全局视角',
  (() => { const s = getScope({ role: 'admin', storeId: 3 }); return s.all === true })())
ok('非 admin 锁定自身 storeId',
  (() => { const s = getScope({ role: 'operator', storeId: 2 }); return s.all === false && s.storeId === 2 })())
ok('兼容蛇形 store_id',
  (() => { const s = getScope({ role: 'finance', store_id: 4 }); return s.storeId === 4 })())
ok('字符串 storeId 转数字',
  (() => { const s = getScope({ role: 'manager', storeId: '5' }); return s.storeId === 5 })())
ok('非 admin 未绑定门店 → 空作用域（fail-closed）',
  (() => { const s = getScope({ role: 'operator', storeId: null }); return s.all === false && s.storeId === null })())
ok('无用户 → 空作用域', getScope(null).storeId === null)

// ---- allowStore ----
const all = getScope({ role: 'admin' })
const s2 = getScope({ role: 'operator', storeId: 2 })
const none = getScope({ role: 'operator' })
ok('admin 可访问任意门店', allowStore(all, 1) && allowStore(all, 999) && allowStore(all, null))
ok('店长可访问本店', allowStore(s2, 2) && allowStore(s2, '2'))
ok('店长不可访问别店', !allowStore(s2, 1) && !allowStore(s2, 3))
ok('店长不可访问无归属记录（null）', !allowStore(s2, null) && !allowStore(s2, undefined))
ok('未绑定门店的非 admin 不可访问任何记录', !allowStore(none, 1) && !allowStore(none, null))

// ---- applyStoreFilter ----
{
  const w = [], p = []
  applyStoreFilter(all, w, p, 'p.store_id')
  ok('admin 不加过滤条件', w.length === 0 && p.length === 0)
}
{
  const w = ['status=?'], p = ['active']
  applyStoreFilter(s2, w, p, 'p.store_id')
  ok('店长追加带别名列过滤', w.length === 2 && w[1] === 'p.store_id=?' && p.length === 2 && p[1] === 2)
}
{
  const w = [], p = []
  applyStoreFilter(none, w, p)
  ok('未绑定门店用恒假条件返回空集', w.length === 1 && w[0] === '1=0' && p.length === 0)
}
{
  const w = [], p = []
  applyStoreFilter(s2, w, p)
  ok('默认列名为 store_id', w[0] === 'store_id=?')
}

// ---- denyIfOutOfScope ----
function fakeRes() {
  return {
    code: 200,
    body: null,
    status(c) { this.code = c; return this },
    json(b) { this.body = b; return this }
  }
}
{
  const res = fakeRes()
  const denied = denyIfOutOfScope({ scope: s2, user: {} }, res, 2)
  ok('本店写操作放行且不写响应', denied === false && res.code === 200 && res.body === null)
}
{
  const res = fakeRes()
  const denied = denyIfOutOfScope({ scope: s2, user: {} }, res, 9)
  ok('跨店写操作被 403 拦截', denied === true && res.code === 403 && /其他门店/.test(res.body?.message || ''))
}
{
  const res = fakeRes()
  const denied = denyIfOutOfScope({ scope: none, user: {} }, res, 1)
  ok('未绑定门店提示“未绑定门店”', denied === true && res.code === 403 && /未绑定门店/.test(res.body?.message || ''))
}
{
  const res = fakeRes()
  const denied = denyIfOutOfScope({ scope: all, user: {} }, res, 7)
  ok('admin 跨店操作放行', denied === false && res.code === 200)
}
{
  // 未预挂 req.scope 时从 req.user 兜底解析（兼容漏挂中间件）
  const res = fakeRes()
  const okReq = { user: { role: 'finance', storeId: 2 } }
  const denied = denyIfOutOfScope(okReq, res, 2)
  ok('req.scope 缺失时按 req.user 兜底', denied === false && okReq.scope.storeId === 2)
}

console.log(`\n${pass} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
