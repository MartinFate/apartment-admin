# 安卓版（APK）构建与使用：本地单机 / 连接服务器

> 状态：**APK 已在本机命令行成功构建**（Capacitor 8.7.1 / JDK 21 / SDK 36 / Gradle 8.14.3），产物 `android/app/build/outputs/apk/debug/app-debug.apk`。
> 定位：一个 APK 内支持两种运行模式，可在「系统设置 → 切换运行模式」随时切换：
> - **本地单机**：数据仅存本机加密 SQLite，一台设备一个账号 + PIN / 生物识别解锁，内置 CT105 种子数据，不上架应用商店。
> - **连接服务器**：使用局域网内 CT105 后台的真实数据，账号密码登录（与 Web 版同一套账号）。
> 与 Web 版关系：共用同一套 Vue 3 + Vant 移动组件，通过 Vite 别名在数据层切换；Web 版 `dist` 零污染（不含任何 Capacitor / hybrid 代码）。

## 0. 混合模式：本地 / 在线切换（APK 专属）

首次启动会显示模式选择界面，二选一：

| 模式 | 数据 | 解锁 | 服务器地址 |
| ---- | ---- | ---- | ---------- |
| 本地单机 | 本机加密 SQLite | PIN / 生物识别 | 无 |
| 连接服务器 | CT105 后台 | 账号密码登录 | 默认 `http://192.168.69.105`，可选时填写 |

**测试连接 CT105 的步骤**：

1. 手机与 CT105（`192.168.69.105`）连**同一局域网 WiFi**。
2. 首次启动选「连接服务器」，确认服务器地址为 `http://192.168.69.105`，点「连接并继续」。
3. 进入登录页，输入 CT105 的有效账号密码（与 Web 版一致）。
4. 登录成功后即可使用工作台 / 房源 / 租户 / 收费等全部功能，数据实时读写服务器。

**切换模式**：进入「系统设置 → 切换运行模式」，确认后会清空模式标记与当前会话并重启，回到模式选择界面。

**技术要点**：

| 路径 | 作用 |
| ---- | ---- |
| `src/hybrid/config.js` | 运行模式与服务器地址存 Capacitor Preferences，内存同步缓存 |
| `src/hybrid/api/index.js` | `@/api` 的运行时代理，按模式把方法调用分派到本地 SQLite 或在线 HTTP |
| `src/hybrid/boot.js` | `@/local-boot` 的启动钩子：本地走解锁，在线注入服务器地址并交给路由守卫引导登录 |
| `src/hybrid/authImage.js` | `@/utils/authImage` 的代理，按模式解析本地 / 在线附件 |
| `src/hybrid/ModeSelectApp.vue` | 首次启动的模式选择界面 |
| `src/hybrid/ModeSwitch.vue` | 系统设置里的切换入口 |
| `vite.config.js` | `VITE_HYBRID=1` 时把上述别名指向 `src/hybrid`；Web / 纯本地版指向各自的空实现或本地适配器 |
| `scripts/build-hybrid.mjs` | 混合版构建入口，`VITE_HYBRID=1`，产物写入 `dist-local` |

在线模式走**标准 XHR/fetch（WebView 网络栈）**，`src/api/request.js` 与 `src/utils/authImage.js` 的 `setApiBaseUrl()` 仅在在线模式由启动钩子注入服务器地址，Web 版不调用、行为不变。安卓清单已加 `usesCleartextTraffic=true` 支持局域网 `http://` 明文。

**跨域依赖 CT105 nginx 的 CORS 头**：`capacitor.config.json` 已设 `CapacitorHttp.enabled=false`。早期版本曾用 CapacitorHttp 原生层绕过 CORS，但真机长时间/快速切页时原生桥接回调会丢失，导致请求 Promise 永久挂起、界面数据全变 0 且不报错（服务端 nginx 日志显示请求根本没发出）。改为标准 XHR 后，跨域由 CT105 nginx `/api/` 段的 CORS 响应头放行（`Access-Control-Allow-Origin $http_origin` + `OPTIONS → 204`）。**若重新部署 CT105 nginx，务必保留这段 CORS 配置**，否则在线模式会因跨域失败连不上；配置备份在服务器 `/etc/nginx/sites-enabled/apartment-admin.bak.cors-20261212`（改动前）与当前生效配置。

**禁用 API 条件缓存（304 空数据坑）**：标准 WebView 会缓存 GET，而 Express 自动给 GET 加 `ETag`；第二次请求带 `If-None-Match` 时服务端回 **304 空响应体**，APP 拿到空数据 → 界面显示"暂无门店/全 0"，表现为「刚进去正常、增删也成功，刷新后数据全没」。双层修复：① CT105 nginx `/api/` 段加 `proxy_set_header If-None-Match ""` / `If-Modified-Since ""`（清空客户端条件头）+ `proxy_hide_header ETag` / `Last-Modified`（隐藏后端校验头）+ `add_header Cache-Control "no-store, no-cache, must-revalidate" always`；备份 `apartment-admin.bak.nocache-20261212`。② APP 在线模式 GET 请求加 `Cache-Control: no-cache` / `Pragma: no-cache` 头 + `_nc` 时间戳参数（`src/api/request.js`，由 `onlineMode` 门控，Web 端零影响）。**重新部署 nginx 时同样必须保留这段禁缓存配置**，否则 304 问题会复现。

### 在线请求稳健性（v2 真机修复）

真机测试中曾出现「首次登录报网络错误，重试即成功」与「快速切换菜单连续弹多个 10000ms 超时、数据不显示」。根因：无 keep-alive 导致每次切页并发 2~4 个请求，请求层超时仅 10s 且每个失败都单独弹窗（**请求彻底卡死、数据全 0 则是 CapacitorHttp 桥接回调丢失，已通过关闭 CapacitorHttp + nginx CORS 根治，见上节**）。本节策略只处理普通网络抖动，集中在 `src/api/requestPolicy.js`（纯逻辑）与 `src/api/request.js`，**全部由 `onlineMode` 门控，Web 端行为完全不变**：

| 策略 | 在线模式 | Web 端 |
| ---- | ---- | ---- |
| 超时 | 30s | 10s（历史值） |
| 网络错误/超时重试 | GET/HEAD/登录 POST 自动重试 1 次（延迟 400ms） | 不重试 |
| 错误 toast | 相同文案 2.5s 内只提示一次 | 每次都提示 |

写请求（收款/退租/新增等 POST/PUT/DELETE）不自动重试，避免超时歧义下重复写；有 HTTP 响应（4xx/5xx）的请求也不重试。重试次数写在 `config.__retryCount` 上，杜绝无限重试与请求风暴。

## 1. 代码结构

| 路径 | 作用 |
| ---- | ---- |
| `capacitor.config.json` | Capacitor 配置，`webDir=dist-local`，应用 ID `com.mlin.apartment.local`。用 JSON 而非 TS 是为了不额外依赖 TypeScript |
| `vite.config.js` | `VITE_LOCAL=1` 时把 `@/api`、`@/api/request`、`@/utils/authImage`、`@/local-boot` 全部切到 `src/local` |
| `src/local/boot.js` / `UnlockApp.vue` | 启动前置：首次设置 PIN，之后 PIN 或生物识别解锁 |
| `src/local/crypto.js` | PBKDF2 派生 SQLCipher 密钥、PIN 摘要、Keystore 保管、生物识别门槛、连续失败锁定 |
| `src/local/db.js` / `schema.js` | SQLCipher 加密库与建表（与服务端 `db.js` 最终字段一致）；首次建库自动导入种子 |
| `src/local/seed/ct105-seed.json` | 从 CT105 导出的业务数据种子（不含账号与附件），首次启动内置，装上即有数据可测 |
| `src/local/logic.js` | 从服务端移植的业务计算：入住首期账单、水电计费、倒抄校验、到期日顺延 |
| `src/local/api/*` | 与 `src/api/*` 同签名的本地实现，含附件上传/读取的本地替身 |
| `src/local/backup.js` | 整库 JSON + 附件 base64 导出/恢复 |
| `scripts/build-local.mjs` | 本地版构建入口，产物写入 `dist-local` |

## 2. 本机一次性环境准备（命令行出包，不装 Android Studio）

版本矩阵已锁定，**不要改成 `@latest`**——当前 latest 已跨到 Capacitor 9，与本项目锁定的 Cap 8 不一致：

| 组件 | 版本 | 说明 |
| ---- | ---- | ---- |
| Node.js | **22+** | Cap 8 要求（本机 22 可用） |
| JDK | **21** | `@capacitor/android@8` 按 Java 21 编译，AGP 8.13 配套 |
| Android SDK Platform | **36** | Cap 8 默认 compileSdk / targetSdk 36 |
| Capacitor core/cli/android | **8.7.1** | 三包必须同版本 |
| sqlite / preferences / filesystem | 8.1.1 / 8.0.1 / 8.1.6 | peer `core >=8` |
| 生物识别 | `@capgo/capacitor-native-biometric@8.9.3` | `NativeBiometric` API；8.9.x 已修复 7.x 的认证绕过漏洞 |
| 安全存储 | `capacitor-secure-storage-plugin@0.14.2` | peer `core >=8` |

`npm run local:deps` 已按上表锁定版本，直接执行即可。JDK 21 可以与旧 JDK 并存，只需把 `JAVA_HOME` 指向 21。

### 2.1 安装 JDK 与 Android CLI

> 2026 年起 Google 已**弃用 `sdkmanager`**，官方推荐用新的 **Android CLI**（`android sdk` 命令）。本方案按新 CLI 走，不再手动解压 `commandlinetools-*.zip`。

1. 安装 **JDK 21**（如 Temurin 21），设置 `JAVA_HOME` 指向它：
   ```powershell
   $env:JAVA_HOME = "<JDK21安装目录>"      # 临时
   ```
   永久生效请在「系统属性 → 环境变量」里新增用户变量 `JAVA_HOME`。
2. 安装 **Android CLI**（Windows）。推荐直接下载启动器，绕开 winget / install.cmd 首次初始化可能卡住的问题：
   ```bat
   curl.exe -fsSL https://dl.google.com/android/cli/latest/windows_x86_64/android.exe -o "%USERPROFILE%\android.exe"
   ```
   把 `%USERPROFILE%` 加进 PATH（或把 exe 放到已在 PATH 里的目录）。验证：`android --version`。
   
   `android.exe` 只是约 3.3 MB 的启动器，首次运行 `android sdk install ...` 时它会自己下载并初始化 SDK 组件，这一步较慢属正常，但不会像 winget 那样无响应。
   
   若想用包管理器：`winget install --id Google.AndroidCLI` 或 `curl.exe -fsSL https://dl.google.com/android/cli/latest/windows_x86_64/install.cmd -o "%TEMP%\i.cmd" && "%TEMP%\i.cmd"`（本地安装无需管理员权限）；两者都会在末尾触发首次初始化，网络不好时可能长时间无输出，此时改用上面的直接下载方式。
3. 用新 CLI 装 SDK 组件（包名用 `/` 分隔，也兼容旧的分号写法）：
   ```bat
   android sdk install platform-tools platforms/android-36 build-tools/36.0.0
   ```
   首次安装若提示 SDK 许可证，按提示接受即可。若因许可证阻塞，可临时用仍随 SDK 分发的旧工具跑一次（仅此一次兜底）：`sdkmanager.bat --licenses`，一路输入 `y`。
4. 设置 `ANDROID_HOME` 指向 SDK 根目录（例如 `%LOCALAPPDATA%\Android\Sdk`），并把 `<SDK>\platform-tools` 加入 `PATH`（`adb` 需要）。Android CLI 自己会找默认 SDK 路径，但 `capacitor`/Gradle 仍需 `ANDROID_HOME`。
5. 安装项目依赖并生成 Android 工程：`npm run local:deps` → `npm run cap:add`。

### 2.2 自检

```bash
npm run cap:doctor
```

会逐项检查 Node / JDK / SDK / 各插件版本 / Android 工程 / dist-local，全部 OK 再继续；有 FAIL 按提示修复。

## 3. 每次改代码后的构建

```bash
npm run cap:apk        # 一条命令：构建前端 → cap sync → gradlew assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`（本机实测约 17 MB，Gradle 8.14.3 首次构建约 5 分钟，之后走增量构建更快）。

> 注意：`cap:apk` 脚本会自动在 `android/` 目录执行 `gradlew assembleDebug`，无需手动 `cd android`。Gradle wrapper 必须在该目录运行，否则会报「does not contain a Gradle build」。

安装（手机开启 USB 调试并连上电脑）：

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

APK 自签名即可自用；不上架商店，也不需要联网权限。若想分步执行：`npm run build:local` → `npm run cap:sync` → `cd android && ./gradlew assembleDebug`。

## 4. 首次使用

打开 APP 进入「创建本地账本」页，填「本机使用者」，然后二选一：

**方式 A：免 PIN 自动解锁（推荐自用）**
1. 勾选「免 PIN 自动解锁」。
2. 点「创建本地账本」。系统生成 32 字节随机密钥 → 存入系统 Keystore（硬件保护）→ 创建加密数据库。
3. 之后每次打开 APP **直接进入，不用输 PIN**；安全性依赖设备锁屏 / 生物识别——别人拿到已解锁的手机仍可打开账本。
4. 卸载 APP 或系统 Keystore 被清时密钥丢失，账本无法恢复；务必先用「导出备份」留档。

**方式 B：PIN 解锁**
1. 不勾选免 PIN，设置 PIN（至少 4 位，建议 6 位）并确认。
2. 设备支持指纹 / 面部时勾选「启用生物识别解锁」。
3. 系统生成 32 字节随机盐 → PBKDF2 派生数据密钥 → Keystore 保管 → 创建加密数据库。
4. 之后每次打开 APP 要求 PIN 或生物识别；连续 5 次 PIN 错误锁定 30 秒。

**首次启动会内置 CT105 的业务数据**（20 房源 / 14 租客 / 21 账单等，不含证件附件），方便装上即测；不含 APP 账号，本机管理员账号始终单独创建。**必须卸载旧 APK 或清除应用数据后重装**，才会触发首次建库并导入种子；覆盖安装不会覆盖已有数据。

**从早期内测版升级**：若旧版首次创建时曾报 `Failed in encryption ... not found`、或被卡在「要求输入 PIN」页（免 PIN 用户从没设过 PIN），直接覆盖安装本版本即可自愈——启动时会自动清理旧模式残留连接并用正确方式重建加密库、导入种子。若仍无法解锁（如 Keystore 密钥已失效），解锁页会出现「重新创建本地账本」按钮，点它清除坏凭据与坏库后回到首次创建流程；重建会丢失此前本机录入的数据，操作前尽量先导出备份。

**若曾报 `Failed in beginTransactionAlready in transaction`**：这是更早内测版种子导入的事务嵌套 bug（单条写语句各自开启事务，与外层事务冲突），本版本已修复（写语句统一关闭自身事务、由外层统一管理）。直接覆盖安装后按上面的方式重建账本即可正常导入种子数据。

**若旧版已能进入工作台但房源 / 租客全是 0**：早期失败版本会留下「有管理员账号但业务表全空」的半初始化库，旧逻辑只看账号表就误判为已初始化、不再导入种子。本版本改为以业务表（rooms）是否有数据判断，检测到半初始化库会在重建时补齐种子数据。覆盖安装后进入若仍是 0 数据，用解锁页的「重新创建本地账本」按钮重建一次即可。

**密钥丢失无法恢复账本**：无论哪种方式，数据密钥只存在 Keystore、不落盘明文，卸载前请先导出备份。

## 5. 日常使用与边界

- 所有页面（工作台、房源、租户、收费账单、提醒、操作日志、系统设置）与 Web 版一致；水电收缴、入住底数、备注可编辑等 v1.9 功能全部保留。
- 数据只在本机加密库与 App 私有目录的附件里；**不调用 CT105 的任何接口**，也不会发企微通知。
- 「系统设置 → 修改我的密码」：PIN 模式下语义是**修改 PIN**（校验旧 PIN 后 rekey 重新加密）；免 PIN 模式下此入口会提示「由设备硬件密钥保护，无需修改」，不产生操作。
- 账号只能有一个；新增 / 删除 / 启用账号的入口会提示「本地单机版不支持」。
- 操作日志写本地 `audit_logs`，不提供删除接口；CSV 导出仍可用。

## 6. 备份与恢复

备份文件写在手机 `Documents/apartment-backup/apartment-<时间戳>.json`，内容包含 8 张表的全部数据 + 所有附件的 base64。

- 导出：调用 `backupApi.saveBackup()`（`src/local/api/index.js` 已导出，可在设置页接入）。
- 恢复：先用 `backupApi.readBackup(文件名)` 读取，再 `backupApi.restoreFromText(文本)`；**恢复前会自动再导出一份当前快照**，避免误覆盖。
- 备份文件含身份证照片，**不要发到群聊或上传到网盘**；建议定期拷贝到加密 U 盘或你自己的 NAS 私有目录。

## 7. 验证清单（在你本机按顺序做）

1. `npm run build` 仍然通过（Web 版没被本地模式污染）。
2. `npm run local:deps` 后 `npm run build:local` 通过，生成 `dist-local/index.html`。
3. `npx cap sync android` 无报错；Android Studio 能编译并安装 APK。
4. 首次打开出现「创建本地账本」，设置 PIN 后进入工作台。
5. 杀掉 APP 重新打开：必须输入 PIN 才能进入；勾选生物识别后可用指纹 / 面部解锁。
6. 连续输错 5 次 PIN，出现 30 秒锁定提示。
7. 新建门店 / 房源 / 入住，确认首期账单自动生成、备注可改、水电底数带出。
8. 分别用收费账单页和工作台弹窗收一次「水电费」（房租填 0），确认账单类型为水电费且房租到期日不变。
9. 上传身份证照片与合同，退出重进后缩略图正常显示；检查照片不在数据库里，而在 App 私有目录。
10. 在「系统设置 → 修改我的密码」改 PIN，重开 APP 用新 PIN 能解锁、数据完好。
11. 导出备份 → 新建一条垃圾数据 → 从备份恢复，垃圾数据消失、附件仍在。
12. 断开手机网络后重复第 7–9 步，确认全部功能可用。

## 8. 常见问题

**能用 DevEco Studio 编译吗？** 不能。DevEco Studio 是鸿蒙原生 IDE，产出的是 HAP，且它自带的鸿蒙 SDK 不能替代 Android SDK。普通安卓手机 / EMUI / HarmonyOS 4 及更早版本请按本文用 Android Studio（或 Android 命令行 SDK + Gradle）编译 APK。只有 HarmonyOS NEXT（纯血鸿蒙）才必须用 HAP，那需要另做 Capacitor 鸿蒙化改造，不在本文范围。

**一定要装完整 Android Studio 吗？** 不一定。JDK 21 + Android CLI（`android sdk install platform-tools platforms/android-36 build-tools/36.0.0`）+ Gradle wrapper 就能命令行出包，本文第 2 节就是这条路径。

## 9. 已知限制

- 生物识别使用 `@capgo/capacitor-native-biometric@8.9.3`，API 为 `NativeBiometric.verifyIdentity()`（成功 resolve、失败 reject）；若换用其他插件需同步改 `src/local/crypto.js` 的封装，PIN 路径不受影响。
- 本地版没有企业微信推送、没有多用户角色、没有门店隔离（只有一台设备一个账号）。
- 不做本地 ↔ 服务器自动同步；如果要换成服务器版，请使用 Web 版或后续再开发同步引擎。
- APK 仅自用自签名，安卓可能提示「未知来源安装」，属正常现象。
