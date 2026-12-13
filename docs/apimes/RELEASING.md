# APIMes Studio 开发、测试、发版手册

适用：桌面端（macOS / Windows / Linux）、安卓、iOS。所有按钮都在
GitHub → `wtj-0527/apimes-studio` → **Actions**。

## 0. 一张表看懂

| 阶段     | 桌面端                                | 安卓                                                 | iOS                                                                                 |
| -------- | ------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 开发自测 | 本地 `pnpm dev`                       | 本地 `expo run:android`                              | Mac + Xcode 直装到自己的 iPhone/iPad（第 5.1 节）                                   |
| 内部测试 | 合并到 main 自动出 **nightly** 测试版 | Android Release，**不勾** publish → 下载 APK 手动装  | iOS Release → TestFlight「APIMes 内部测试」组                                       |
| 外部测试 | —（nightly 就是公开测试通道）         | —                                                    | iOS Release **勾** `distribute_external` → 「APIMes Testers」组（需苹果 Beta 审核） |
| 正式版   | APIMes Studio Release 填版本号        | Android Release **勾** publish（以后加 Google Play） | App Store Connect 提交审核 → 手动发布                                               |

原则：**先内部、后外部、最后正式**；任何一步没过，不进入下一步。

## 1. 版本号规则

- 三端统一用 `x.y.z`（semver），从 **0.0.1** 开始。
- 小修 `z+1`；新功能 `y+1`；大改版 `x+1`。
- 桌面端版本号只在发正式版时填写。nightly 自动编号为 `<上一个正式版的 patch+1>-nightly.N`。
- 手机端版本号写在 `mobile/app.json`，只通过 **Mobile Version Bump** 修改：它会开一个 PR，合并即可。
  - 安卓内部号 versionCode 自动按版本号算：0.0.1 → 100，0.1.0 → 10000，1.2.3 → 1020300。
  - iOS 构建号（build number）由发版流程自动 +1，不用管。
- **版本号什么时候算「用掉」：**
  - iOS：只有某个版本**通过 App Store 审核**后，才不能再上传同号版本。
    - 上传 TestFlight（内部或外部）**不会**占用版本号。
    - 同一个 0.0.1 可以反复上传 0.0.1(1)、0.0.1(2)……直到满意再提交 App Store。
  - 安卓：APK 一旦 publish，这个版本号就用掉了，下次必须升版本。
    - 不勾 publish 的测试构建不占号。
  - 桌面：一旦发了正式版，这个版本号就用掉了。

## 2. 日常开发

1. 从 main 开分支，改代码。
2. 推送后开 PR，CI 跑完全绿才合并。
3. 合并到 main 后自动发生：
   - 桌面端出一个新的 **nightly**，发到 `download.apimes.com/desktop/nightly`。装了 nightly 的人会自动更新。
   - 手机端**不会**自动发版。

## 3. 桌面端

### 3.1 内部测试（nightly）

- 不用操作：每次合并 main 自动构建。
- macOS 包已用 Developer ID 签名并经苹果公证，双击即可打开；Windows、Linux 暂未签名。
- macOS 包要等苹果公证完才上架（通常几十分钟，首次可能几小时），不会拖住 Windows、Linux：
  - 这两个平台构建完就先发布。
  - macOS 包先提交公证；**APIMes Studio macOS Notarization** 每 15 分钟查一次，苹果通过后自动上架 macOS，并加进 GitHub Release。
  - 苹果拒绝时这个 workflow 会失败一次，日志里有苹果给的原因；这个 macOS 包不会上架，之前的 macOS 版本继续有效。
- 测试人员从首页下载 nightly，或在 App 里「检查更新」。

### 3.2 发正式版

1. Actions → **APIMes Studio Release** → Run workflow。
2. `version` 填版本号，例如 `0.0.1`，然后运行。
3. 约 1 小时后：
   - 生成 GitHub Release「APIMes Studio 0.0.1」。
   - 首页下载按钮和正式版用户的自动更新都切到这个版本（macOS 等苹果公证通过后再切，见 3.1）。
   - 装了老测试版（`0.0.0-nightly.N`）的用户也会自动升到正式版。

## 4. 安卓

### 4.1 内部测试

1. 如果版本号要升：Actions → **Mobile Version Bump** → 选 patch / minor / major（或填确切版本）→ 运行 → 合并它开出的 PR。
2. Actions → **Mobile Android Release** → `release_version` 留空，`publish_github_release` **不勾** → 运行。
3. 运行完，在该次运行页面底部 Artifacts 下载 APK，手动装到测试手机。
   - 这一步不会推送给任何用户。

### 4.2 发正式版

- 用**同一个提交**再跑一次 Mobile Android Release，这次**勾** `publish_github_release`。
- 所有装了 APK 的手机都会收到更新提示。
- 以后上 Google Play：用备份包里同一把签名钥匙（「上传自己的签名密钥」），把这一步产出的包上传 Play Console。

## 5. iOS

### 5.1 开发自测：Mac 直装到 iPhone / iPad（不经过 TestFlight）

第一次准备（只做一次）：

1. Mac 上装 Xcode（App Store），打开一次并在
   Xcode → Settings → Accounts 登录 Apple 账号（团队 tuanjie wang，`JKJJ2392HQ`）。
2. 装 Node 24 和 pnpm：`brew install node pnpm`；装 CocoaPods 依赖用的 Ruby/Bundler（macOS 自带 Ruby 即可）。
3. iPhone / iPad：设置 → 隐私与安全性 → **开发者模式**打开（需重启），然后用数据线连 Mac 并点「信任」。

每次安装：

```bash
git clone https://github.com/wtj-0527/apimes-studio.git   # 第一次
cd apimes-studio && git pull
pnpm install
cd mobile
APIMES_STUDIO_IOS_APS_ENVIRONMENT=development npx expo prebuild --platform ios --no-install
bundle install && (cd ios && bundle exec pod install)
open ios/APIMes.xcworkspace
```

在 Xcode 里：

1. 左侧选 `APIMes` 项目 → Signing & Capabilities → Team 选 **tuanjie wang**，勾 Automatically manage signing。
2. 顶部设备选你的 iPhone 或 iPad。
3. Product → Scheme → Edit Scheme → Run → Build Configuration 选 **Release**（和正式版行为一致）。
4. 按 ▶ Run。第一次 Xcode 会自动把设备登记到开发者账号。

这种安装不占用任何版本号，也不经过苹果审核，适合每次改完先自己看。

### 5.2 内部测试（TestFlight 内部组）

1. Actions → **Mobile iOS Release** → Run workflow：
   - `release_version`：填要测的版本（如 `0.0.1`），留空就用 `app.json` 里的版本。
   - `distribute_external`：**不勾**。
2. 约 40 分钟上传完成，苹果处理 10–20 分钟后：
   - 「APIMes 内部测试」组的人在 iPhone 的 TestFlight App 里直接安装，**不需要审核**。
   - 内部组最多 100 人，必须是 App Store Connect 的团队用户（用户和访问里邀请，角色给「营销」即可）。
3. 有问题就修代码 → 合并 → 再跑一次。同一个版本号会变成 0.0.1(2)、0.0.1(3)……

### 5.3 外部测试（TestFlight 外部组）

内部测试没问题后：

1. 再跑一次 Mobile iOS Release，**勾** `distribute_external`。也可以在 App Store Connect → TestFlight 里手动把已有构建加入「APIMes Testers」。
2. 每个新版本的第一个构建要过苹果 Beta 审核，通常一天内。
   - 首次需要在 TestFlight →「测试信息」填好：反馈邮箱、审核联系人（姓名、电话、邮箱）、审核用演示账号。
3. 审核通过后，外部测试者通过邮箱邀请或公开链接安装。

### 5.4 发正式版（App Store）

1. App Store Connect → APIMes → iOS App → 新建版本（如 0.0.1），填写：
   - 截图（6.9 寸 iPhone 必填；支持 iPad 则 13 寸 iPad 也必填）
   - 描述、关键词、技术支持网址、隐私政策网址
   - App 隐私问卷、年龄分级、出口合规（只用 HTTPS 选「否」）
2. 「构建版本」选内部 / 外部测试通过的那个构建 → **提交审核**，通常 1–3 天。
3. 发布方式选「**手动发布**」。审核通过后，按计划和其他平台同一天点「发布」。
4. 发布后这个版本号就用掉了，下个版本先跑 Mobile Version Bump。

## 6. 首发 0.0.1 清单

- [ ] iOS：Mac 直装自测（5.1）→ TestFlight 内部测试（5.2）→ 外部测试（5.3，可选）→ 提交 App Store 审核（5.4）
- [ ] 安卓：0.0.1 内部测试 APK（4.1）→ Google Play 开户并提交审核
- [ ] 桌面：nightly 测试通过
- [ ] 苹果、谷歌都审核通过后，同一天：
  - App Store 点发布
  - Google Play 发布
  - 安卓 APK publish（4.2）
  - 桌面 APIMes Studio Release `version=0.0.1`（3.2）
- 已装旧测试版 0.0.81 APK 的手机：手动装一次 0.0.1 APK（可直接覆盖），之后恢复自动更新。

## 7. 凭据（都已配置在仓库 Secrets，备份包里有原件）

| 用途                                        | GitHub Secret                                 | 备份包里的文件                            |
| ------------------------------------------- | --------------------------------------------- | ----------------------------------------- |
| App Store Connect API（iOS 上传、Mac 公证） | `ASC_KEY_ID` `ASC_ISSUER_ID` `ASC_API_KEY_P8` | `apple/AuthKey_*.p8`、`apple/asc-api.env` |
| 团队 ID                                     | `APPLE_TEAM_ID`                               | `apple/asc-api.env`                       |
| iOS 发布证书（2027-12-10 到期）             | `IOS_DIST_CERT_P12` `IOS_DIST_CERT_PASSWORD`  | `apple/ios_distribution.*`                |
| Mac Developer ID 证书（2028-01-09 到期）    | `MAC_CERTS` `MAC_CERTS_PASSWORD`              | `apple/developer_id_application.*`        |
| 安卓签名                                    | `APIMES_STUDIO_ANDROID_*`                     | `android/`                                |
| 桌面自动更新签名                            | —                                             | `desktop-updater/`                        |

证书到期前一个月重新生成，并更新对应的 Secret。
