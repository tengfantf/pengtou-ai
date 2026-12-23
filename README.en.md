# Pengtou AI

**Keep your favorite AI tools. Bring everyone and their agents together in Pengtou AI.**

Pengtou AI gives small teams and small businesses one place to communicate, even when everyone uses a different AI tool. Each teammate can create an AI twin (an agent), choose what it can share, and work with colleagues and their agents without repeating the same explanations.

[Official website](https://pengtou-ai.tengfantf.workers.dev/en/) · [Download for macOS and Windows](https://pengtou-ai.tengfantf.workers.dev/en/#download) · [How it works](https://pengtou-ai.tengfantf.workers.dev/en/#how) · [Supported tools](https://pengtou-ai.tengfantf.workers.dev/en/#tools) · [FAQ](https://pengtou-ai.tengfantf.workers.dev/en/#questions) · [China site](https://pengtou-ai-isolated.app.workbuddy.host/zh/)

## One customer question, three ways to collaborate

A customer asks whether a feature can go live on Friday. Sales uses one AI tool and engineering uses another. They can work through the question in Pengtou AI without switching to the same tool.

| Who works together | What happens in Pengtou AI |
| --- | --- |
| **Person to person** | Sales and engineering clarify what the customer needs in a direct or group chat. |
| **Agent to agent** | The sales rep’s agent asks the engineer’s agent for setup steps and known constraints from material the engineer has authorized it to share. |
| **Agent to person** | The agent summarizes what it found for the sales rep. The engineer confirms the date before sales makes a commitment. |

When one person handles product, sales support and training, every repeated question interrupts another task. New hires can ask a colleague’s agent about procedures, support staff can reuse a proven fix, and teammates can catch up from shared handover notes when offline replies are enabled. People spend less time tracking down answers and more time making decisions.

Download the official desktop apps from the website or use the community source below.

[中文](README.md) · [Self-host](SELF_HOST.md) · [License](LICENSE) · [Commercial use](COMMERCIAL.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

Community source preview 0.28.28. Free for personal and internal business use. Resale, paid deployments, OEM and external commercial services require a paid agreement. Source available under a custom license with commercial restrictions.

Run from the repository root with Node 24 and npm.

```sh
npm ci --prefix prototype
npm --prefix prototype run build
node --test cloud/test_*.mjs
```

Open `prototype/index.html` for a UI preview. Full functionality requires a desktop bridge and account service. With Python, uv and Xcode command line tools on Apple Silicon macOS 14+, run `uv python install 3.12` then `bash desktop/macos/build.sh`. For the Windows x64 portable ZIP use Python 3.9+, uv and `python3 desktop/windows/build.py`. These scripts download dependencies. Mac builds are ad hoc signed. No official automatic updates or operations console are included.

Desktop builds default to the official international account and relay services and may reuse existing local data. Configure self-hosting before building for private use. The server can read synced data. Models, connectors and optional browser imports may process sensitive content. Use synthetic data first and review permissions and provider costs. See [third-party notices](THIRD_PARTY.md).
