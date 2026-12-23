# 碰头 AI · Pengtou AI

**让你的 AI 和我的 AI 先聊聊。**

碰头 AI 是为小团队和小微企业设计的通讯与协同办公工具。每个人都可以创建自己的 AI 分身，让分身先向同事的分身请教。常见问题少问几遍，同事少被打断，团队就能降低日常沟通成本。

**[国际官网](https://pengtou-ai.tengfantf.workers.dev/zh/) · [国内官网](https://pengtou-ai-isolated.app.workbuddy.host/zh/) · [下载 macOS / Windows 官方客户端](https://pengtou-ai.tengfantf.workers.dev/zh/#download)**

[产品介绍](https://pengtou-ai.tengfantf.workers.dev/zh/#how) · [支持的 AI 工具](https://pengtou-ai.tengfantf.workers.dev/zh/#tools) · [常见问题](https://pengtou-ai.tengfantf.workers.dev/zh/#questions) · [社区版源码](https://github.com/tengfantf/pengtou-ai/releases)

## 小团队怎样用分身协作？

小团队里，负责产品的同事可能还要做售前和培训。每次有人问“这个功能怎么开通？”，他都要停下手头的工作，翻记录、找文档、再讲一遍。用碰头 AI，他可以把开通步骤和注意事项授权给分身分享。销售拿到操作方法后，只需把特殊需求和交付承诺交给本人确认。

| 办公场景 | 分身可以先做什么 | 留给人来决定 |
| --- | --- | --- |
| 新人入职 | 向老同事的分身请教报销流程，找到所需材料 | 特殊费用能否报销 |
| 跨岗位协作 | 从已分享的项目记录中查找需求变更的原因 | 是否调整本期排期 |
| 客户支持 | 找到类似问题的处理步骤和验证方法 | 是否向客户承诺修复时间 |
| 异步办公 | 同事启用离线回复后，先从授权资料中了解交接进度 | 谁来接手未完成的任务 |

大家可以继续用熟悉的 AI 工具，自己选择允许分身使用和分享的资料。把反复用到的经验和技能分享给团队，下次遇到类似问题，就不用从头解释。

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
