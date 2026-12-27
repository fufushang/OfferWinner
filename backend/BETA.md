# Beta account service

Serve the account API and website on the same origin. The service listens on loopback port 18745. Deploy the account service modules from `backend/` with `src/shared/preferences.json`. Set `ACCOUNT_WEB_ROOT` to a deployment directory containing `src/renderer`, `src/shared/preferences.json`, `src/shared/access-time.js` and the bilingual `website` directory. The handler serves website assets from its allowlist.

### 管理员与托管服务使用期限

先为管理员注册现有账号并设置密码。以账号服务用户身份运行以下命令，使用服务配置中的同一个 `ACCOUNT_DB`。在验证器中手动添加一个基于时间的密钥，选用 SHA-1、六位验证码和 30 秒周期。使用密码管理器生成至少 20 随机字节的 Base32 密钥，按命令提示输入密钥和当前验证码。密钥及验证码通过隐藏输入读取。

```sh
python3 server.py --admin enroll --email admin@example.org
python3 server.py --admin revoke --email admin@example.org
```

开通后，等验证器刷新验证码，再从 `/admin` 或官网「我的账号」的管理后台链接登录。二次验证绑定当前浏览器会话，有效期一小时。重新登记验证器或撤销角色会立即结束已验证的后台会话。公开部署需在同一 HTTPS 域名转发 `/admin`、`/web-api/admin/` 和对应静态资源。

仅用于本机 WSL 的后台可用 `python3 server.py --admin grant-local --email admin@example.org` 给指定的现有密码账号开通本机管理员角色。该角色需有正常的浏览器登录会话，仅在账号服务的本机回环 HTTP 入口生效。

启用此版本后，平台托管回答、字幕翻译和语音服务要求有效授权。已有用户也要在切换前安排授权，模拟订单与外部结账链接均独立于人工授权。已有会话可继续处理，到期后禁止发起新的托管请求或新的语音连接。本地练习和自带密钥模式沿用各自的访问规则。使用记录自服务升级后开始采集，旧账户缺少注册时间时显示空值。

### Account-managed AI

Install `backend/requirements-managed.txt` for the account service interpreter and set `MANAGED_DEEPSEEK_KEY` and `MANAGED_DEEPGRAM_KEY` in a service-only environment file with mode `0600`. Keep that file outside the checkout, website, release archives and installers. The service authenticates both providers with the desktop account session, streams answers through DeepSeek Flash and relays audio over WebSocket with a single-use ticket. The relay requires a Deepgram key with transcription access. The Windows customer build enables this mode in `src/shared/beta.json`; `INTERVIEW_MANAGED_AI=0` is an explicit opt-out for development with local provider keys.

The administrator's saved model takes precedence over the environment default. When the saved model is `deepseek-v4-pro`, use Flash for images, fast spoken turns and live caption translations. Use Pro for other text, including OCR-only requests. Set `MANAGED_LIVE_FLASH=0` or `MANAGED_CAPTION_FLASH=0` to disable the respective text optimization. If a text call fails before streaming with a service error 429 or 502, retry once on the other DeepSeek model. Image requests never retry on the text-only model. Other provider selections keep their own routing.

When there is no saved model, to switch hosted interview answers, screenshot questions and caption translations to GPT, set `MANAGED_ANSWER_PROVIDER=quanzil` and `MANAGED_QUANZIL_KEY` in the same private service environment file and restart the account service. The default relay model is `gpt-5.4`. Set `MANAGED_QUANZIL_MODEL` to override it with a compatible GPT model enabled for the token. Set `MANAGED_ANSWER_PROVIDER=deepseek` and restart to switch back.

For remote customers, configure the same HTTPS origin in the server and client, proxy WebSocket upgrades on `/managed/voice`, and leave proxy buffering off on `/managed/deepseek`. The default client origin matches the cloud service in `deploy/interview.service`. For local development set `INTERVIEW_ACCOUNT_ORIGIN=http://127.0.0.1:18745`.

Use `python3 tools/package-public-windows.py` with the verified local release ZIP, a new output ZIP, the public `--origin`, a higher `--version` and the original `--source-sha256`. Publish the resulting archive to the customer instance after checking the homepage, browser login, streamed answers and voice over that HTTPS origin. Allow requests of up to 38 MiB and use a proxy read timeout of at least 150 seconds on the managed API.

For an internet deployment, terminate HTTPS at a reverse proxy, pass the original Host header, disable access logging of request bodies and rate-limit registration, sign-in and recovery on both the desktop and web API routes. Set the following in the service user's private `~/.config/interview-accounts.env` (mode 0600), then restart the user service. Use a verified sender and an SMTP provider with TLS.

```ini
ACCOUNT_PUBLIC_ORIGIN=https://beta.example.org
ACCOUNT_WEB_ROOT=/opt/interview-accounts/web
ACCOUNT_SMTP_HOST=smtp.example.org
ACCOUNT_SMTP_PORT=587
ACCOUNT_SMTP_MODE=starttls
ACCOUNT_MAIL_FROM=accounts@example.org
ACCOUNT_SMTP_USER=provider-account
ACCOUNT_SMTP_PASSWORD=provider-secret
```

Port 465 uses `ACCOUNT_SMTP_MODE=tls`. For a distributable public build set `src/shared/beta.json` to the same HTTPS origin before packaging. A test launch can override it with `INTERVIEW_ACCOUNT_ORIGIN`. Keep the client, proxy and service origins in sync. Browser account settings are at `/my-account`, and the old `/dashboard` URL redirects there. Browser sessions use HttpOnly cookies, with Secure on the public origin. Desktop sessions use the OS credential store.

### Checkout links on the public pricing page

For live Paddle payments, see [PADDLE.md](PADDLE.md). The legacy ACCOUNT_CHECKOUT_MONTHLY_PASS_URL and ACCOUNT_CHECKOUT_QUARTERLY_PASS_URL links are only used when the integrated checkout is disabled.

### Google sign-in for the desktop app

Google sign-in and linking are disabled in Windows 1.16.12. Keep the desktop
`googleSignIn` option unset and the Nginx block for `/auth/google/` in place
until the provider is configured. For a future rollout, test the callback in
staging, remove that block, validate and reload Nginx, and ship a new client
with `googleSignIn` set to `true` in its packaged `src/shared/beta.json`.
Update the disabled-state acceptance checks when enabling the feature.

Deploy `google_login.py` alongside `server.py` and install the updated `requirements-managed.txt`. Create a Google OAuth client of type Web application and register the exact redirect URI `<ACCOUNT_PUBLIC_ORIGIN>/auth/google/callback`. Set `ACCOUNT_GOOGLE_CLIENT_ID` and `ACCOUNT_GOOGLE_CLIENT_SECRET` in the account service's private environment file and restart the service. For a separate local test client, register the fixed loopback account service origin and the same callback path. Configure the consent screen and add test users before checking the flow in the packaged app.

The proxy must forward the public Host and serve these routes over HTTPS. Exclude `/auth/google/` from proxy access logging or omit its query string and headers. Google returns its authorization code to the server, then the browser delivers a one-time handoff to the desktop app's local listener. Keep the OAuth client secret on the server.

Existing password users can sign in and link Google from the desktop Account dialog. New Google users can set an app password through the existing email recovery flow. That password also works for web account sign-in and password-confirmed account deletion. Configure recovery mail on deployments that enable Google.

Publish the archive and manifest with `tools/package-demo-downloads.sh`. Keep `tools/Install-Windows.ps1` inside the desktop package. Users on 1.4.0 or earlier need the existing manual installer once. Subsequent Windows releases prompt at startup, verify the ZIP, install alongside the current version and offer restart. Users launching the loose portable EXE should use the installed shortcut after updating. Billing remains simulated.

The publisher scans earlier numbered Windows ZIPs, preserves the previous current ZIP, and writes the current version, byte size, SHA-256 and descending history into `windows-release.json`. Publish a new version number for changed bytes. Both the web and desktop Previous versions page use this manifest. Only Windows downloads are published.

### English support widget

The English site uses the `/site/support-chat` route. It reads the English FAQ and manual from the website directory. The server prefers the dedicated support key and otherwise uses the existing managed DeepSeek configuration. Local mode rejects forwarded requests. Set PUBLIC_ENGLISH_SUPPORT=1 behind the same-origin HTTPS proxy to enable English support with the managed DeepSeek key. The proxy limits each IP to six requests per minute with a burst of four. The service caps model requests at twelve per minute and two concurrent requests. The Chinese site opens the WeChat contact code.

Messages keeps five conversations in session storage for this tab, up to twenty exchanges per conversation. Clear history removes them. Each model request includes at most three previous exchanges. The support ticket link opens a separate form and never submits chat history automatically.

### Replying to support tickets

Open **Support tickets** at `/support` or `/en/support` to create or read a ticket. Sending a follow-up returns its status to **Open**. Tickets created with an earlier client appear in the same list.

From the WSL account service directory, the service operator can list tickets and update them with the local CLI. The command uses the same SQLite database as the service. `--reply -` reads a multiline message from standard input.

```sh
cd /opt/interview-accounts
python3 support.py list
python3 support.py update TICKET_ID --status in_progress --reply "We are investigating."
python3 support.py update TICKET_ID --status resolved --reply "The fix is available."
```
