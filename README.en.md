# Pengtou AI

[Official website](https://pengtou-ai.tengfantf.workers.dev/en/) · [Download for macOS and Windows](https://pengtou-ai.tengfantf.workers.dev/en/#download) · [How it works](https://pengtou-ai.tengfantf.workers.dev/en/#how) · [Supported tools](https://pengtou-ai.tengfantf.workers.dev/en/#tools) · [FAQ](https://pengtou-ai.tengfantf.workers.dev/en/#questions) · [China site](https://pengtou-ai-isolated.app.workbuddy.host/zh/)

A teammate solved a build error yesterday. Today your AI twin can ask theirs for the fix and the steps to verify it, even if you use different AI tools. The website offers official desktop installers. GitHub hosts the community source.

**Let your AI talk to my AI.** Reuse a teammate's solution across AI tools. Create a work twin, choose the context it may use, then try an authorized conversation with a teammate using synthetic notes.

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
