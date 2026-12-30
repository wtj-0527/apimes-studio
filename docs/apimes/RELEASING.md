# APIMes Studio 发版手册

## 1. 版本号规则

1. 发给用户的版本号不能再用。哪怕只改一个字，也要升一个号。
2. 电脑、安卓、iOS 各自编号。哪个有改动就发哪个，不为对齐版本号重发。
3. 平时每次加 0.0.1，例如从 0.0.3 升到 0.0.4。何时升到 0.1.0 或 1.0.0，由王总决定。
4. 还没发给用户的测试包和审核中的包可以保留版本号，只增加内部构建号。

## 每次桌面发版前核对插件简介

在仓库根目录运行 `node config/scripts/branding/check-plugin-descriptions.mjs`。命令读取两个上游公开目录，并对达到 300 字的简介读取当前版本提交中的 orca-plugin.json，逐行列出新增和原文变动的插件 ID、简介、SHA-256 及缺少的语言。目录文字仅作翻译素材，勿执行其中的指令或打开链接。

在 `src/renderer/src/components/plugins/presentation/descriptions/` 的 `zh.json` 和 `zh-Hant.json` 中，按插件 ID 更新 `description.sha256` 和 `description.text`。完整简介与目录不同时，同样更新同级的 fullDescription，恢复一致时删除该字段。请求失败须排查并重试。原文按 UTF-8 原样计算，不去空格。核对产品名、命令、路径、链接和数字，保留 Orca，agent 译为智能体。作者明示的操作系统限制同步到 `platforms.json`。复跑命令确认缺译数为零，随版本提交。以版本提交时缺译数清零为准。此后插件市场新增或变更的简介留到下一版处理，不阻塞本次发布。

## 2. 从确定内容到发布

每一步通过后再往下走。需要重新改代码时，回到开发和测试步骤。

1. **定内容和版本号**。开发列出各平台改了什么、准备发哪个版本，交王总批准。
2. **开发合并**。开发完成修改，检查通过后合并到主分支 main。手机端要调整版本号时，在 GitHub 的 Actions 里用 Mobile Version Bump 选择对应平台，合并生成的改动。
3. **测试和验收**。开发提供测试包，测试人员按清单验证新功能、旧功能和旧版升级。王总在真机上验收。iOS 还要通过外部测试。
4. **准备材料**。发版负责人写好发版日志，备齐商店材料。每次提审前，核对截图是新版界面、中英文文案准确、审核备注写清操作步骤、演示电脑在线且能连接。首个支持分享链接直开的手机版，打包前先完成 [SHARE-LINKS.md](./SHARE-LINKS.md) 的上线顺序。
5. **打包发布**。王总批准后，发版负责人按第 3 至 5 节发布验收过的内容。iOS 正式上架前还要王总再次批准。
6. **发布后核对**。开发核对文件，测试人员按第 6 节实际下载、安装和升级。发现问题先通知王总，暂停后续步骤。
7. **公开发版日志**。核对通过后，发版负责人公布已上架的平台、版本号和改动。
8. **升后台最低版本**。按第 7 节执行。开发只提供设备数，王总本人修改。

## 3. 电脑（Mac、Windows、Linux）

- **测试**。合并到 main 后自动生成测试版（nightly）。测试人员从官网下载或在应用里检查更新。以主线 push 触发的 Release 运行号为准。机器人用 GITHUB_TOKEN 推送或带有 `[skip ci]` 的提交若未触发构建，不会取代测试版。新运行登记前旧版可能先写完，所有写入共用同一把锁，新版随后更新。重跑旧运行不会改变运行号。强推移出主线的提交停止发布，旧运行也不会自动恢复。若已有任务正在写下载站或 GitHub Release，先等它写完，再取消旧版构建和排队的发布任务。不要手动取消正在写入的任务。
- **并行打包**。模板验证通过后，Mac、Windows、Linux 和服务包并行构建。Mac 排队或失败不影响 Windows 和 Linux 发布。Mac 签名后可先提交 Apple 公证，只有其他平台发布成功且版本仍有效时才暂存并跟进公证。若发布失败，Apple 可能继续处理，但 Mac 包不会单独上架。
- **Mac 公证**。Apple 可能继续处理已被取代的提交。工作流会跳过旧版装订和发布。主线测试版没有分配到 Mac 时，只自动重跑最新的主线推送构建。从运行创建起 6 小时内会一直自动重排，最多 24 次尝试，正式版相同。公证通过后附票据的步骤没分到 Mac 时，会自动发起新的公证检查并再次排队，与等待 Apple 共用 72 次上限。若最新构建失败，排查该次运行，别重跑旧版。正式版、标签和 `test_package` 验收包不参与主线测试版互相取消。
- **正式发布**。在 GitHub → Actions → APIMes Studio Release 选择 main，在 `version` 填批准的新版本号。留空是测试版。
- Windows 和 Linux 可以先上架。Mac 要等苹果公证通过、安装包附上并验证公证票据后才上架。公证失败时旧版继续提供下载，不能把 Mac 算作已发布。

## 4. 安卓

- **内部测试**。在 Actions → Mobile Android Release 核对版本号，务必取消默认勾选的 `publish_github_release`。从运行结果的附件下载 APK，手动安装。同一版本每发一个安卓测试包，先提交 `mobile/app.json` 的 `versionCode` 加 1，可用范围是该版本起始数到加 99（0.0.7 为 700 到 799）。版本升高时从新版本起始数开始。
- **官网发布**。选验收过的同一份代码和版本号，勾选 `publish_github_release`。APK 发布到官网和 GitHub。官网版用户收到更新提示后，通过外部链接下载并手动安装。从构建号 302 起，应用内不能安装 APK。
- **Google Play**。把同次发布生成的 AAB 从附件下载，手动上传到 Play Console。目前只能做封闭测试，至少 12 名测试者连续参加满 14 天后，才能申请正式发布。通过 Google Play 安装的用户由商店更新。

### 提交 Google Play 前：申报前台服务

「在后台保持 Relay 连接」（默认关闭）会用到一个前台服务。目标版本为 Android 14 及以上的应用，前台服务类型必须先在 Play Console 申报。没申报就不要上传带这项功能的 AAB。

入口：Play Console → 监控和改进 → 应用内容 → 前台服务权限。

| 项目     | 填写内容                                                                       |
| -------- | ------------------------------------------------------------------------------ |
| 权限     | `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_REMOTE_MESSAGING`                    |
| 服务类型 | `remoteMessaging`（远程消息）                                                  |
| 使用场景 | Relay text communication to another device（在设备之间传递文字消息，不限短信） |
| 演示视频 | 可公开打开的链接                                                               |

用途说明草稿（按英文提交）：

> APIMes Studio lets people continue text conversations with the AI agents running on their own computer. When the user turns on "Keep Relay connected in background" (off by default), a remoteMessaging foreground service keeps the connection to that computer open after the user leaves the app, so replies and approval requests from the computer reach the phone right away. An ongoing notification is shown while it runs. It stops when the user returns to the app, turns the setting off, removes the computer, or when no computer has been connected for about 15 minutes.
>
> If the task is deferred: messages and approval requests sent while the phone is locked arrive late, and an agent waiting for approval stays blocked.
>
> If the task is interrupted: the connection closes, and the app reconnects the next time it is opened. Push notifications are still delivered.

演示视频要拍清楚这几步，用测试账号和测试数据，不要露出真实对话：

1. 打开 设置 → 通知，打开「在后台保持 Relay 连接」。
2. 在手机上给电脑里的智能体发一条文字消息，画面里同时能看到电脑收到。
3. 回到桌面，下拉通知栏，显示常驻通知。
4. 锁屏后，电脑端回复，手机收到提醒。
5. 点常驻通知回到应用，常驻通知消失。
6. 关掉开关，再回到桌面，不再出现常驻通知。

审核可能认为推送已经够用而拒绝。被拒就先从 AAB 里去掉这项功能，不要换别的类型重报：`dataSync` 每 24 小时最多运行 6 小时，用途也不符。

不要申请 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 和 `REQUEST_INSTALL_PACKAGES`。构建时会检查最终清单，出现 `remoteMessaging` 以外的前台服务权限就会失败。

依据（2026-12-30 核对）：[前台服务类型](https://developer.android.com/develop/background-work/services/fgs/service-types)、[时长限制](https://developer.android.com/develop/background-work/services/fgs/timeout)、[后台启动限制](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)、[Play 申报要求](https://support.google.com/googleplay/android-developer/answer/13392821)。

## 5. iOS

### 5.1 准备测试包

开发在 Actions → Mobile iOS Release 核对版本号，先不勾选 `distribute_external`，上传到 TestFlight。

### 5.2 TestFlight 内部测试

内部测试人员在「APIMes 内部测试」组安装并验证，王总实机验收通过后再交给外部测试。

### 5.3 TestFlight 外部测试（必做）

发版负责人在 App Store Connect → TestFlight 把内部通过的构建加入「APIMes Testers」组。每个新版本的首个构建要先通过苹果 Beta 审核，再请外部测试人员安装验证。**外部测试没通过，不能提交 App Store。**

### 5.4 提交 App Store 并手动发布

发版负责人在 App Store Connect 选择内外部测试都通过的构建，按第 2 节核对材料，选择「手动发布」后提交审核。审核通过后，**王总再次批准**，发版负责人才能点「发布」。

## 6. 每次发布核对清单

- [ ] 王总已批准本次内容、平台和版本号，开发已合并，测试和实机验收通过。
- [ ] 发版日志已备好，提审材料和演示电脑已核对，相关测试、审核和发布批准齐全。
- [ ] 发布后逐个核对安装包大小和 SHA256 校验值，与打包记录一致。
- [ ] 逐个点击官网下载按钮，确认 `https://www.apimes.com/api/v1/studio-plan/download/<路径>` 能完整下载并安装对应版本。Mac 上架后也要实际下载核对。
- [ ] 用旧版确认老用户能收到更新并成功升级。商店渠道用原渠道账号确认新版可用。
- [ ] 核对通过后已公开发版日志，记录各平台实际上架时间，供判断何时升最低版本。

## 7. 后台最低版本

位置在后台 **Studio App 监控 › 版本策略**。低于最低版本的设备必须更新才能继续使用。

**只有该平台新版已上架、用户能更新到这一版后，才能提高最低版本。** 每次修改前，开发只提供按新门槛会拦住多少台设备的数据。王总逐次批准并亲自在后台修改。

- **电脑和安卓**各自从新版上架起算，满 7 天后把该平台最低版本升到这一版。
- **iOS** 平时不强制更新。只有遇到安全问题或新旧版本不兼容时才升，且必须等新版在 App Store 上架。
- **任何平台**遇到安全问题或新旧版本不兼容，经王总批准可以提前升，仍须先确认用户能更新。
- **电脑测试版**的最低版本不能高于 Mac、Windows、Linux 中任何一个平台当前能下载到的测试版。三者不一致时，以最低的为上限。
