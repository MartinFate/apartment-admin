// 本地单机版构建：强制 VITE_LOCAL=1，把数据源切到本地 SQLite 适配器。
// 产物写入 dist-local，Web 版 dist 不受影响。
// 直接调用 Vite 的 JS 入口，避免 Windows 下 npx.cmd 的 EINVAL 问题。
import { spawnSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const result = spawnSync(process.execPath, [viteBin, 'build', '--outDir', 'dist-local'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_LOCAL: '1' }
})
if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
