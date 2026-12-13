<h1 align="center">
  <img src="resources/build/icon.png" alt="APIMes Studio" width="64" valign="middle" /> APIMes Studio
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-7C3AED?style=flat" alt="License: MIT" />
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-7C3AED?style=flat-square" alt="Supported platforms: macOS, Windows, and Linux" />
</p>

<p align="center"><a href="#english">English</a></p>

<h3 align="center">一个桌面应用，用你的 APIMes 套餐运行所有编程智能体。</h3>

APIMes Studio 是一款桌面 AI 编程工作台。在这台电脑上登录一次 APIMes，Claude Code、Codex、Pi、OpenCode、Grok、Kimi Code、Qwen Code 等智能体就都会使用你的 APIMes Token Plan，并在同一个模型列表里选择套餐内的全部模型。

## 功能

- **一次登录，所有智能体可用：** 登录 APIMes 后，APIMes Studio 会给它支持的智能体配好接入地址和模型，密钥只放在启动环境里，不写进智能体的配置文件。退出登录会移除这些配置，你自己的设置保持不变。
- **统一的模型列表：** 对话框和新建工作区用同一个可搜索的模型列表，推理强度按所选模型显示。
- **对话或终端：** 同一个智能体可以用对话界面运行，也可以用原生命令行运行。
- **并行工作区：** 每个任务一个独立的 Git 工作树，多个智能体同时工作、互不干扰。
- **Bots：** 让智能体在后台接手任务、协调多个子智能体，完成后交回结果。
- **内置浏览器、编辑器和代码评审：** 预览页面、查看改动、提交和创建 PR，都在一个窗口里完成。
- **套餐用量：** 在应用里查看 Token Plan 的用量和重置时间。

## 下载

正式安装包和自动更新之后会在 APIMes 官网提供。在此之前，测试版本发布在本仓库的 Releases（`apimes-nightly`）。安装包暂未签名。

## 开始使用

1. 安装并打开 APIMes Studio。
2. 打开 **设置 → AI 提供商账户 → APIMes**，点击 **登录 APIMes**，在弹出的 APIMes 页面确认设备码。
3. 新建对话或工作区，选择智能体和模型即可开始。没有安装的智能体，菜单里会给出安装入口。

## 从源码构建

需要 Node.js 24 和 pnpm（版本见 `package.json` 的 `packageManager`）。

```bash
pnpm install
pnpm dev
```

APIMes Studio 在上游代码之上的改动和维护方式见 [docs/apimes/FORK.md](docs/apimes/FORK.md)。

## 与 Orca 的关系和许可

APIMes Studio 是 [Orca](https://github.com/stablyai/orca) 的分支（fork）。Orca 由 Lovecast Inc. 开发，采用 [MIT 许可](LICENSE)。

按照 MIT 许可的要求：

- 本仓库保留了上游的版权声明和许可全文（[LICENSE](LICENSE)，原样保留）。软件的全部或主要部分在分发时都附带这份声明。
- APIMes Studio 在上游代码之上的修改同样以 MIT 许可发布。
- 软件按“原样”提供，不附带任何担保。

APIMes Studio 是独立产品，与 Orca、Lovecast Inc. 没有隶属关系，也未获得其认可。“Orca”名称和标识归其所有者所有。APIMes Studio 使用自己的名称和图标；账户、手机中转、分享、反馈和应用更新都使用 APIMes 的服务，不会连接 Orca 的账户或云服务，也不会把你的 APIMes 登录信息发给 Orca。插件市场、插件安全名单和智能体状态规则仍从 Orca 公开的 GitHub 仓库和 orca.dev 静态文件下载，这些请求不带任何账户信息。

---

<h2 id="english">English</h2>

**APIMes Studio** is a desktop AI coding workbench. Sign in to APIMes once on your computer, and Claude Code, Codex, Pi, OpenCode, Grok, Kimi Code, Qwen Code and other coding agents run on your APIMes Token Plan. Every model of the plan is listed in one model picker.

- **One sign-in for every agent.** APIMes Studio configures each supported agent's endpoint and models. The key stays in the launch environment and is never written to an agent's config files. Signing out removes these entries and keeps your own settings.
- **One model list** for chats and new workspaces, with reasoning levels per model.
- **Chat or terminal**, parallel Git-worktree workspaces, bots, and a built-in browser, editor and code review.
- **Plan usage** and reset times shown in the app.

**Download:** installers and auto-update will be offered on the APIMes website. Until then, test builds are published under this repository's Releases (`apimes-nightly`). They are not signed yet.

**Build from source:** Node.js 24 and pnpm, then `pnpm install` and `pnpm dev`. See [docs/apimes/FORK.md](docs/apimes/FORK.md) for how APIMes Studio changes the upstream code.

**Upstream and license.** APIMes Studio is a fork of [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and released under the [MIT License](LICENSE). As the MIT License requires, the upstream copyright notice and permission notice are kept unchanged in [LICENSE](LICENSE) and ship with the software. APIMes Studio's own changes are also MIT-licensed. The software is provided "as is", without warranty. APIMes Studio is an independent product, not affiliated with or endorsed by Orca or Lovecast Inc. "Orca" and its logo belong to their owners. APIMes Studio uses its own name and icons. Accounts, the phone relay, sharing, feedback and app updates use APIMes services: the app does not connect to Orca's accounts or cloud services and never sends your APIMes sign-in to Orca. The plugin marketplace, the plugin safety list and the agent state rules are still downloaded from Orca's public GitHub repositories and static files on orca.dev, without any account data.
