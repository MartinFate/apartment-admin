// APK 混合版构建：强制 VITE_HYBRID=1，同一产物内按运行模式切换本地 SQLite / 在线 HTTP。
// 产物写入 dist-local（与 capacitor.config.json 的 webDir 一致），Web 版 dist 不受影响。
// 直接调用 Vite 的 JS 入口，避免 Windows 下 npx.cmd 的 EINVAL 问题。
import { spawnSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const result = spawnSync(process.execPath, [viteBin, 'build', '--outDir', 'dist-local'], {
  cwd: root,
  stdio: 'inherit',
  // VITE_LOCAL=1 让设置页显示本地备份入口（本地模式下可用）；
  // vite.config.js 的 hybrid 分支优先于 local，数据层仍走运行时代理。
  env: { ...process.env, VITE_HYBRID: '1', VITE_LOCAL: '1' }
})
if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
