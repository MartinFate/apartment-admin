// 本地单机库建表语句：与 server/src/db.js 保持同一套最终形态字段。
// 服务端是「CREATE + 幂等 ALTER 迁移」，本地是全新库，直接写最终列，避免重复迁移逻辑。

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT DEFAULT '',
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  store_id INTEGER DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  manager TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  water_price NUMERIC DEFAULT 0,
  electricity_price NUMERIC DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  room_no TEXT NOT NULL,
  floor INTEGER DEFAULT 0,
  area NUMERIC DEFAULT 0,
  type TEXT DEFAULT '',
  rent NUMERIC DEFAULT 0,
  deposit NUMERIC DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'empty',
  water_meter NUMERIC DEFAULT 0,
  electricity_meter NUMERIC DEFAULT 0,
  meter_date TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_store ON rooms(store_id);

CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  id_card TEXT DEFAULT '',
  store_id INTEGER NOT NULL,
  room_id INTEGER DEFAULT NULL,
  check_in_date TEXT DEFAULT '',
  contract_end TEXT DEFAULT '',
  rent_due_date TEXT DEFAULT '',
  checkin_water_reading NUMERIC DEFAULT NULL,
  checkin_electricity_reading NUMERIC DEFAULT NULL,
  checkin_meter_date TEXT DEFAULT '',
  deposit NUMERIC DEFAULT 0,
  rent NUMERIC DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  check_out_date TEXT DEFAULT '',
  attachments TEXT DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tenants_store ON tenants(store_id);
CREATE INDEX IF NOT EXISTS idx_tenants_room ON tenants(room_id);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  no TEXT UNIQUE NOT NULL,
  tenant_id INTEGER DEFAULT NULL,
  tenant_name TEXT DEFAULT '',
  store_id INTEGER DEFAULT NULL,
  room_no TEXT DEFAULT '',
  amount NUMERIC DEFAULT 0,
  paid_at TEXT DEFAULT '',
  remark TEXT DEFAULT '',
  rent_amount NUMERIC DEFAULT 0,
  utility_mode TEXT DEFAULT '',
  water_mode TEXT DEFAULT '',
  electricity_mode TEXT DEFAULT '',
  rent_old_due TEXT DEFAULT '',
  rent_new_due TEXT DEFAULT '',
  water_reading NUMERIC DEFAULT 0,
  water_usage NUMERIC DEFAULT 0,
  water_price NUMERIC DEFAULT 0,
  water_fee NUMERIC DEFAULT 0,
  electricity_reading NUMERIC DEFAULT 0,
  electricity_usage NUMERIC DEFAULT 0,
  electricity_price NUMERIC DEFAULT 0,
  electricity_fee NUMERIC DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_store ON payments(store_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid ON payments(paid_at);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER DEFAULT NULL,
  tenant_name TEXT DEFAULT '',
  store_id INTEGER DEFAULT NULL,
  store_name TEXT DEFAULT '',
  room_no TEXT DEFAULT '',
  type TEXT DEFAULT '',
  content TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unread',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_store ON reminders(store_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor_id INTEGER DEFAULT NULL,
  actor_name TEXT DEFAULT '',
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  module TEXT NOT NULL DEFAULT 'other',
  target_id TEXT DEFAULT '',
  target_label TEXT DEFAULT '',
  method TEXT DEFAULT '',
  path TEXT DEFAULT '',
  ip TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'success',
  status_code INTEGER DEFAULT 200,
  detail TEXT DEFAULT '',
  request_id TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);
CREATE INDEX IF NOT EXISTS idx_audit_module_target ON audit_logs(module, target_id);

CREATE TABLE IF NOT EXISTS push_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE,
  title TEXT DEFAULT '',
  ok INTEGER NOT NULL DEFAULT 0,
  error TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_created ON push_logs(created_at);
`

export const TABLES = [
  'users',
  'stores',
  'rooms',
  'tenants',
  'payments',
  'reminders',
  'audit_logs',
  'push_logs'
]
