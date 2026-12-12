// PIN / 生物识别 / 密钥保管。
// 安全模型：
// - PIN 不落盘；只保存 PBKDF2 的盐与 SHA-256 校验摘要；
// - SQLCipher 数据密钥由 PIN 派生后放进系统 Keystore（SecureStoragePlugin），
//   生物识别只是「取用 Keystore 密钥」的授权门槛，不参与密钥派生；
// - 换 PIN 时对数据库执行 PRAGMA rekey，否则旧密钥会永久锁死数据。
import { Preferences } from '@capacitor/preferences'
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin'
import { NativeBiometric } from '@capgo/capacitor-native-biometric'

export const PREF = {
  initialized: 'ap_local_initialized',
  salt: 'ap_local_pin_salt',
  pinHash: 'ap_local_pin_hash',
  bioEnabled: 'ap_local_bio_enabled',
  failCount: 'ap_local_fail_count',
  lockUntil: 'ap_local_lock_until',
  ownerName: 'ap_local_owner_name',
  noPin: 'ap_local_no_pin'
}

const DB_KEY = 'ap_local_db_key'
const MAX_FAIL = 5
const LOCK_MS = 30 * 1000

export function randomHex(bytes = 32) {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function pbkdf2(pin, saltHex, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' },
    base,
    256
  )
  return bytesToHex(bits)
}

// PIN 校验摘要：与数据密钥使用不同派生轮数，且输入加固定域分隔，避免两者互相推导
export function pinDigest(pin, saltHex) {
  return pbkdf2(`verify:${pin}`, saltHex, 60000)
}

// SQLCipher 密钥：64 位十六进制字符串（32 字节）
export function deriveDbKey(pin, saltHex) {
  return pbkdf2(`dbkey:${pin}`, saltHex, 150000)
}

export async function getPref(key) {
  const { value } = await Preferences.get({ key })
  return value ?? ''
}

export async function setPref(key, value) {
  await Preferences.set({ key, value: String(value) })
}

export async function removePref(key) {
  await Preferences.remove({ key })
}

export async function isInitialized() {
  return (await getPref(PREF.initialized)) === '1'
}

export async function saveDbKey(key) {
  await SecureStoragePlugin.set({ key: DB_KEY, value: key })
}

export async function readDbKey() {
  try {
    const { value } = await SecureStoragePlugin.get({ key: DB_KEY })
    return value || ''
  } catch {
    return ''
  }
}

export async function createCredential(pin, ownerName) {
  const salt = randomHex(32)
  const key = await deriveDbKey(pin, salt)
  const digest = await pinDigest(pin, salt)
  await saveDbKey(key)
  await setPref(PREF.salt, salt)
  await setPref(PREF.pinHash, digest)
  await setPref(PREF.ownerName, ownerName || '本机用户')
  await setPref(PREF.failCount, 0)
  return { salt, key }
}

// 免 PIN 模式：数据库密钥是应用生成的随机串，只存系统 Keystore（硬件保护），
// 不经过 PIN 派生。启动时不弹解锁界面，直接读 Keystore 密钥打开库。
// 安全性依赖设备锁屏 / 生物识别：他人拿到已解锁的手机仍可打开账本。
export async function createHardwareCredential(ownerName) {
  const key = randomHex(32)
  await saveDbKey(key)
  await setPref(PREF.noPin, '1')
  await setPref(PREF.ownerName, ownerName || '本机用户')
  await setPref(PREF.failCount, 0)
  return { key }
}

export async function isNoPinMode() {
  return (await getPref(PREF.noPin)) === '1'
}

// 清除本地凭据与数据库密钥，让初始化失败（如首次建库报错）后能重新走创建流程。
// 注意：这只删凭据，不删数据库文件；真正的库重建由 db.resetDb() 负责。
export async function clearCredentials() {
  await SecureStoragePlugin.remove({ key: DB_KEY })
  for (const k of [
    PREF.initialized, PREF.salt, PREF.pinHash, PREF.noPin,
    PREF.bioEnabled, PREF.failCount, PREF.lockUntil, PREF.ownerName
  ]) {
    await removePref(k)
  }
}

// 换 PIN：调用方须先用旧 key 打开库，拿到新 key 后执行 PRAGMA rekey 再调用本函数更新凭据
export async function rotateCredential(pin, ownerName) {
  const salt = await getPref(PREF.salt)
  if (!salt) throw new Error('本地凭据未初始化')
  const key = await deriveDbKey(pin, salt)
  const digest = await pinDigest(pin, salt)
  await saveDbKey(key)
  await setPref(PREF.pinHash, digest)
  if (ownerName) await setPref(PREF.ownerName, ownerName)
  return key
}

export async function verifyPin(pin) {
  const lockUntil = Number(await getPref(PREF.lockUntil)) || 0
  if (Date.now() < lockUntil) {
    const sec = Math.ceil((lockUntil - Date.now()) / 1000)
    throw new Error(`尝试次数过多，请在 ${sec} 秒后重试`)
  }
  const digest = await pinDigest(pin, await getPref(PREF.salt))
  if (digest !== (await getPref(PREF.pinHash))) {
    const fail = (Number(await getPref(PREF.failCount)) || 0) + 1
    await setPref(PREF.failCount, fail)
    if (fail >= MAX_FAIL) {
      await setPref(PREF.lockUntil, Date.now() + LOCK_MS)
      await setPref(PREF.failCount, 0)
      throw new Error(`连续 ${MAX_FAIL} 次错误，已锁定 30 秒`)
    }
    throw new Error(`PIN 错误，还可尝试 ${MAX_FAIL - fail} 次`)
  }
  await setPref(PREF.failCount, 0)
  await removePref(PREF.lockUntil)
  return true
}

export async function biometricsAvailable() {
  try {
    const res = await NativeBiometric.isAvailable()
    return !!res.isAvailable
  } catch {
    return false
  }
}

export async function biometricsEnabled() {
  return (await getPref(PREF.bioEnabled)) === '1'
}

export async function setBiometricsEnabled(enabled) {
  await setPref(PREF.bioEnabled, enabled ? '1' : '0')
}

// 生物识别通过后才读取 Keystore 里的密钥；失败/no-sensor 由调用方回退 PIN。
// @capgo/capacitor-native-biometric 的 verifyIdentity 成功时 resolve、失败时 reject，
// 与旧 Biometrics.verify() 返回 { verified } 的契约不同。
export async function unlockWithBiometrics() {
  if (!(await biometricsEnabled())) throw new Error('未启用生物识别')
  try {
    await NativeBiometric.verifyIdentity({
      reason: '验证身份以解锁本地公寓账本',
      title: '公寓账本',
      subtitle: '验证身份以解锁本地账本',
      maxAttempts: 3
    })
  } catch (e) {
    if (e?.message?.toLowerCase?.().includes('cancel')) throw new Error('已取消生物识别')
    throw new Error('生物识别未通过，请改用 PIN')
  }
  const key = await readDbKey()
  if (!key) throw new Error('未找到本地密钥，请用 PIN 解锁')
  return key
}
