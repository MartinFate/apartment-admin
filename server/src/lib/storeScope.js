// 门店级数据隔离：把「当前登录者能看到哪些门店」收敛成一处纯逻辑。
// 零依赖（不 import db / express），便于离线单测；Express 响应相关helper也只依赖传入的 res。
//
// 规则：
//   - admin：all=true，跨全部门店（系统管理需要全局视角）；storeId 可能为空，不影响。
//   - 其他角色（manager / operator / finance）：锁定 users.store_id，仅能读写本店数据。
//   - 非 admin 且未绑定 store_id：视为无任何门店权限，列表返回空集、写操作 403。
//     这样新账号忘记绑定门店时不会意外读到全店数据（fail-closed）。

export function getScope(user) {
  if (!user) return { all: false, storeId: null }
  if (user.role === 'admin') return { all: true, storeId: null }
  const raw = user.storeId ?? user.store_id
  const n = Number(raw)
  return { all: false, storeId: Number.isFinite(n) && n > 0 ? n : null }
}

/** 目标记录的 store_id 是否在当前作用域内。null/undefined 的记录对非 admin 一律不可见。 */
export function allowStore(scope, storeId) {
  if (!scope || scope.all) return true
  if (!scope.storeId) return false
  const n = Number(storeId)
  return Number.isFinite(n) && n > 0 && n === scope.storeId
}

/**
 * 给列表查询追加门店过滤条件（原地修改 where / params）。
 * @param {object} scope getScope() 的结果
 * @param {string[]} where SQL WHERE 片段数组
 * @param {any[]} params 对应占位符参数数组
 * @param {string} column 列名，可带表别名（如 'p.store_id'）。仅代码内常量，不接受用户输入。
 */
export function applyStoreFilter(scope, where, params, column = 'store_id') {
  if (!scope || scope.all) return
  if (!scope.storeId) {
    // 未绑定门店：用恒假条件返回空集，而不是放行全表
    where.push('1=0')
  } else {
    where.push(`${column}=?`)
    params.push(scope.storeId)
  }
}

/**
 * 写操作 / 详情接口的越权拦截。命中越权时直接写 403 响应并返回 true。
 * 用法：if (denyIfOutOfScope(req, res, row?.store_id)) return
 */
export function denyIfOutOfScope(req, res, storeId) {
  const scope = req.scope || (req.scope = getScope(req.user))
  if (allowStore(scope, storeId)) return false
  const msg = !scope.all && !scope.storeId
    ? '账号未绑定门店，请联系管理员'
    : '无权访问其他门店的数据'
  res.status(403).json({ message: msg })
  return true
}
