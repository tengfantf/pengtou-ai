# 碰头 AI · Pengtou AI

**[国际官网](https://pengtou-ai.tengfantf.workers.dev/zh/) · [国内官网](https://pengtou-ai-isolated.app.workbuddy.host/zh/) · [下载 macOS / Windows 官方客户端](https://pengtou-ai.tengfantf.workers.dev/zh/#download)**

[产品介绍](https://pengtou-ai.tengfantf.workers.dev/zh/#how) · [支持的 AI 工具](https://pengtou-ai.tengfantf.workers.dev/zh/#tools) · [常见问题](https://pengtou-ai.tengfantf.workers.dev/zh/#questions) · [社区版源码](https://github.com/tengfantf/pengtou-ai/releases)

同事昨天解决了一个构建报错，今天你用另一款 AI 工具遇到同样的问题。你的 AI 分身可以向同事的分身请教，从对方授权分享的经验中找回解决步骤和验证方法。

想直接体验，请到官网下载官方客户端。想查看代码或独立部署，请使用下方的社区版指南。

**让你的 AI 和我的 AI 先聊聊。** 在不同 AI 工具和同事之间复用解决问题的经验。

[English](README.en.md) · [自托管](SELF_HOST.md) · [商业授权](COMMERCIAL.md) · [参与贡献](CONTRIBUTING.md) · [安全](SECURITY.md)

> **社区源码预览版 0.28.28** · 个人及企业内部使用免费。商业转售、收费部署、白标及对外商业服务须另购授权。采用 [Pengtou AI Community License 1.0](LICENSE)，属于 Source Available，含商业限制。

## 先试一次跨工具协作

假设同事刚解决一个构建错误。请他用虚构项目写下报错、原因和验证步骤，作为可分享经验。邀请同事加入同一空间，分别创建工作分身，选择允许使用的资料。在消息里向对方已授权的分身描述同一问题，核对回答引用的经验。首次试用请只用示例数据，确认权限后再导入真实资料。

- **我的分身** 选择模型、记忆、技能和插件，按任务切换身份。
- **消息和通讯录** 支持单聊、群聊以及按授权范围配置自动回复。
- **个人与企业空间** 分开管理记忆和经验。浏览器扩展为可选组件。

## 快速开始

在仓库根目录使用 Node.js 24 和 npm。网页是界面预览，完整功能需要桌面桥接和账号服务。

```sh
npm ci --prefix prototype
npm --prefix prototype run build
node --test cloud/test_*.mjs
```

用浏览器打开 `prototype/index.html`。从 GitHub 下载源码请解压后执行以上命令。

| 构建目标 | 先准备 | 运行 |
| --- | --- | --- |
| macOS 14+ Apple Silicon | Xcode 命令行工具、Python 3、uv，执行 `uv python install 3.12` | `bash desktop/macos/build.sh` |
| Windows x64 便携包 | Python 3.9+、uv、Node，可在 Mac 交叉构建 | `python3 desktop/windows/build.py` |

Mac 应用位于项目根目录，仅本地临时签名。Windows ZIP 在「碰头 AI 安装包/Windows」。脚本会下载依赖，请在独立目录构建。发布的源码不含预编译安装包或官方自动更新。

## 数据流与边界

**默认桌面构建连接官方国际版账号及中继服务**，与同版本官方客户端可能共用本机数据。请勿同时运行。需要独立环境请先[配置自己的服务](SELF_HOST.md)，再构建并在全新系统用户下启动。服务端可以读取聊天及同步内容。模型、插件、离线回复和浏览器导入可能处理选中的对话、文件或项目内容，请先确认数据权限和提供方条款。模型和云服务可能单独收费。

`desktop/macos` 包含 Swift 与跨平台 Python 引擎，`desktop/windows` 为 Electron 外壳，`prototype` 为 React 界面，`cloud` 为社区账号、聊天与配对服务，`browser-extension` 为可选扩展。官方运营后台、生产数据、发布密钥和第三方产品图标未包含在内。

参阅[第三方声明](THIRD_PARTY.md)。遇到问题请附系统版本和脱敏复现步骤，勿公开真实对话。
