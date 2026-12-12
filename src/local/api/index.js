// 本地单机版统一 API 出口：与 src/api/index.js 完全同名同签名。
export {
  authApi,
  userApi,
  storeApi,
  roomApi,
  tenantApi,
  paymentApi,
  reminderApi,
  dashboardApi,
  auditApi
} from './endpoints'
export { backupApi } from '../backup'
