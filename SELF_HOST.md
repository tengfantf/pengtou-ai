# 独立部署 · Self-hosting

This preview combines accounts, chat and relay in a single Cloudflare Worker with SQLite Durable Objects. Use a separate Cloudflare account or project, fresh secrets and a fresh desktop OS user. No production data, admin panel, email credentials or update signing service are included. Provider costs may apply.

## 1. 本机验证 / Local smoke test

Node 24, npm, OpenSSL, POSIX shell. Run from the root in a new checkout. Keep the generated file private. The local test does not send email.

```sh
(umask 077; set -C; for k in CONSOLE_HASH SPACE_VAULT_KEY EMAIL_CODE_SECRET PASSWORD_PEPPER; do echo "$k=$(openssl rand -hex 32)"; done > .dev.vars)
npx wrangler@4.172.1 dev --local --port 8787
```

In a second terminal run `curl http://127.0.0.1:8787/health`. Expect service pengtou-accounts-v1. Desktop requires HTTPS/WSS, so local HTTP alone cannot sign you in.

## 2. 独立云服务 / Private deployment

1. Change the name in wrangler.json to an unused Worker name. Use a new project. Keep all three bindings. The email integration requires a dedicated Google account. Copy cloud/apps-script/Code.gs into Apps Script, set the script property MAIL_SCRIPT_SECRET to a new 64-character lowercase hex value, and deploy a web app running as the owner that accepts requests without interactive login. The handler checks signed requests. Use the deployment ID, not its URL. Check mail quotas.
2. Run `npx wrangler@4.172.1 login`. Create a private JSON object outside the checkout with four independent new secrets named CONSOLE_HASH, SPACE_VAULT_KEY, EMAIL_CODE_SECRET and PASSWORD_PEPPER (each generated separately with `openssl rand -hex 32`), plus MAIL_SCRIPT_SECRET matching the script, MAIL_SCRIPT_ID and MAIL_FROM (the sender Gmail address). Protect this file and back up the keys securely. Loss of keys can make data inaccessible. Do not reuse test values.
3. Run `npx wrangler@4.172.1 deploy --secrets-file /absolute/path/to/private.json`. Confirm HTTPS /health on your Worker. Configure access limits, backups and monitoring before accepting real users. Test with a new mailbox and two isolated clients before production. Do not set LOCAL_ONLY or LOGIN_VAULT_KEY.
4. Edit desktop/macos/region.json for both platforms. Set account and relay to the same Worker hostname without scheme or path. Set storage, keychain and winDir to unique names for your instance and site to your own HTTPS site. Leave updates.invalid unchanged. Rebuild both clients. There is no automatic migration from official accounts.

本机仅验证服务启动。真实邮箱登录需要自行配置发信服务，桌面端需要 HTTPS/WSS。请在首次启动前把账号与中继域名都换成自己的域名，使用独立系统用户。请妥善备份密钥。服务默认支持注册，不要将未经访问控制和隐私评估的实例用于敏感业务。此版本不含官方后台和更新服务。
