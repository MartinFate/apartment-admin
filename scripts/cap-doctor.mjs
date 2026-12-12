// 本地单机版 Android 命令行工具链自检：只读检查，不下载、不修改任何文件。
// 用法：npm run cap:doctor
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const ok = (s) => `  OK   ${s}`
const bad = (s) => `  FAIL ${s}`
const info = (s) => `  --   ${s}`
let failures = 0

function check(label, cond, detail) {
  if (cond) console.log(ok(`${label}${detail ? ' — ' + detail : ''}`))
  else {
    console.log(bad(`${label}${detail ? ' — ' + detail : ''}`))
    failures += 1
  }
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { shell: process.platform === 'win32', encoding: 'utf8' })
  if (r.error) return ''
  if (r.status !== 0) return ''
  return `${r.stdout || ''}${r.stderr || ''}`.trim()
}

console.log('=== 本地单机版 Android 工具链自检 ===')
console.log('目标：Capacitor 8 / JDK 21 / Android SDK 36 / Node 22+')

const nodeVer = process.versions.node.split('.').map(Number)
check('Node.js >= 22（Cap 8 要求）', nodeVer[0] >= 22, process.version)

const javaOut = run('java', ['-version'])
const javaMatch = /version\s+"(?:1\.)?(\d+)/.exec(javaOut)
const javaMajor = javaMatch ? Number(javaMatch[1]) : 0
check('JDK 21（Cap 8 要求）', javaMajor === 21, javaMajor ? `JDK ${javaMajor}` : '未找到 java')
console.log(info(`JAVA_HOME = ${process.env.JAVA_HOME || '(未设置)'}`))

// winget 安装 Android CLI 后需重启 shell 才进 PATH；同时探测 winget 包目录，避免旧 shell 误报失败
function findAndroidCli() {
  let out = run('android', ['--version'])
  if (/^\d/.test(out) || /android/i.test(out)) return out
  const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local')
  const base = path.join(local, 'Microsoft', 'WinGet', 'Packages')
  try {
    const dirs = fs.readdirSync(base).filter((d) => /AndroidCLI/i.test(d))
    for (const d of dirs) {
      const exe = path.join(base, d, 'android.exe')
      if (fs.existsSync(exe)) {
        const r = spawnSync(exe, ['--version'], { encoding: 'utf8' })
        out = `${r.stdout || ''}${r.stderr || ''}`.trim()
        if (/^\d/.test(out) || /android/i.test(out)) return out
      }
    }
  } catch { /* 目录不存在则忽略 */ }
  return ''
}
const androidCli = findAndroidCli()
const androidCliOk = /^\d/.test(androidCli) || /android/i.test(androidCli)
check('Android CLI（android sdk 命令）', androidCliOk, androidCliOk ? androidCli.split('\n')[0] : '未找到 android 命令')

const sdkRoot = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || ''
check('ANDROID_HOME 已设置（Capacitor/Gradle 需要）', !!sdkRoot, sdkRoot || '(空)')
if (sdkRoot) {
  check('Android SDK 目录存在', fs.existsSync(sdkRoot), sdkRoot)
  const platforms = path.join(sdkRoot, 'platforms')
  const has36 = fs.existsSync(path.join(platforms, 'android-36'))
  check('SDK Platform 36（Cap 8 要求）', has36, `android-36:${has36}`)
  const buildTools = path.join(sdkRoot, 'build-tools')
  if (fs.existsSync(buildTools)) {
    console.log(info(`build-tools: ${fs.readdirSync(buildTools).join(', ')}`))
  } else {
    check('build-tools 目录', false, '不存在')
  }
  check('platform-tools / adb', fs.existsSync(path.join(sdkRoot, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')))
}

const capPkgs = ['@capacitor/core', '@capacitor/cli', '@capacitor/android', '@capacitor-community/sqlite',
  '@capacitor/preferences', '@capacitor/filesystem', '@capgo/capacitor-native-biometric', 'capacitor-secure-storage-plugin']
for (const name of capPkgs) {
  const p = path.join(root, 'node_modules', ...name.split('/'), 'package.json')
  if (!fs.existsSync(p)) {
    check(`依赖 ${name}`, false, '未安装')
    continue
  }
  const version = JSON.parse(fs.readFileSync(p, 'utf8')).version
  const majorOk = name.includes('@capacitor/') || name.includes('capgo') || name.includes('sqlite')
    ? version.startsWith('8.')
    : name.includes('secure-storage') ? version.startsWith('0.14.') : true
  check(`依赖 ${name}`, majorOk, version)
}

check('Capacitor Android 工程已生成', fs.existsSync(path.join(root, 'android', 'gradlew')) || fs.existsSync(path.join(root, 'android', 'gradlew.bat')))
check('dist-local 已构建', fs.existsSync(path.join(root, 'dist-local', 'index.html')))

console.log(failures === 0 ? '\n全部通过，可以执行 npm run cap:apk' : `\n${failures} 项未通过，按 docs/ANDROID-LOCAL.md 第 2 节逐项修复`)
process.exit(failures ? 1 : 0)
