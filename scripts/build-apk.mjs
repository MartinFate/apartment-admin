// 命令行出包：构建前端 → cap sync → gradlew assembleDebug → 打印 APK 路径。
// 不依赖 Android Studio IDE，只需要 JDK + Android SDK + Gradle wrapper。
// 用法：npm run cap:apk
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const win = process.platform === 'win32'

function step(label, cmd, args, cwd = root) {
  console.log(`\n=== ${label} ===`)
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: win })
  if (r.error || r.status !== 0) {
    console.error(`[失败] ${label}`)
    process.exit(r.status || 1)
  }
}

step('1/3 构建混合版前端（本地/在线可切换）', process.execPath, [path.join(root, 'scripts', 'build-hybrid.mjs')])
step('2/3 同步 Capacitor 工程', win ? 'npx.cmd' : 'npx', ['cap', 'sync', 'android'])

const gradlew = path.join(root, 'android', win ? 'gradlew.bat' : 'gradlew')
if (!fs.existsSync(gradlew)) {
  console.error('[失败] android/gradlew 不存在，请先执行 npm run cap:add')
  process.exit(1)
}
// Gradle wrapper 必须在 android/ 目录执行，否则会当成项目根目录、找不到 settings.gradle
step('3/3 Gradle 构建 Debug APK', gradlew, ['assembleDebug', '--no-daemon'], path.join(root, 'android'))

const apk = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
if (!fs.existsSync(apk)) {
  console.error(`[失败] 未找到 APK：${apk}`)
  process.exit(1)
}
console.log(`\n构建成功：${apk}`)
console.log(`安装命令：adb install -r "${apk}"`)
