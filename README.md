# OfferWinner

[官网](https://offerwinner.com) · [Windows 下载](https://offerwinner.com/#download) · [作者 fufushang](https://github.com/fufushang) · [MIT](LICENSE)

OfferWinner 是一款基于 Electron 的桌面面试练习工具，支持双路语音转写、简历与岗位资料、笔试截图解题、会议记录和本机复盘。仓库包含桌面端、Python 账户服务和网站源码。

## 快速开始

建议使用 Node.js 24（最低版本 22.16），在项目根目录执行以下命令。

```sh
npm ci
npm test
npm start
```

Windows 用户安装依赖后也可以双击 `Start.cmd`。执行 `npm run portable` 可在 `dist/` 下创建便携版，打包时请保留完整目录及许可文件。

发布前请运行 `npm run audit:release`，并阅读 [开源与私有部署说明](SECURITY.md)。公开仓库使用示例联系方式和无收款功能的占位图。

## 使用和数据说明

默认服务地址和托管模式由 [桌面配置](src/shared/beta.json) 指定。使用自建服务请阅读 [账户服务说明](backend/BETA.md) 和 [支付沙箱说明](backend/PADDLE.md)。开源许可不包含托管服务额度、模型密钥或商户凭据。

请在获得授权的场合录音和截屏。根据配置，转写、截图、对话和相关资料可能发送到托管服务或所选模型提供商。请勿把真实密钥、简历、交易数据或用户记录提交到仓库。

Use **Sign in → Create account** to register. The desktop client encrypts its 30-day session token with the OS credential store. Signing out revokes that session and closes the account's workspace. Practice history, API credentials, voice profiles, templates and documents are separated by service origin and immutable account ID. These are application-level boundaries. People who share an OS login can still read local files outside the app.

For upgrades, keep the existing account signed in through the first launch. The authenticated previous owner can import the recordings tagged to that account, its preparations and uniquely linked resumes. Shared, unowned or ambiguous material stays in the original profile and must be re-imported manually. Older API credentials and free-form instructions must be set again. Deploy the account service with `accountId` support before distributing this client.

## Local coding workspace

Open **Settings** and enter a DeepSeek API key. On Windows, press **Ctrl+H** to capture the primary screen and **Solve** to send that screenshot to DeepSeek Flash. For text-only processing, select **Send recognized text only** under **Coding workspace → Windows screenshot input**. Typed problems can also be submitted with **Solve problem**. Debug and Follow up include the preceding question and answer. Optional local vision mode supports up to three screenshots and requires a separate running Ollama service.

A second screenshot in the same context can carry a failed example or follow-up. Solve uses the previous screenshot, its completed answer, and the selected code language. Start Over and session boundaries clear that context. In text-only mode both screenshots are recognized locally.

### Account and billing demo

The desktop client reads the default service from `src/shared/beta.json`. To use your own hosted service, set `INTERVIEW_ACCOUNT_ORIGIN` to its HTTPS origin before launching the client. Keep the API behind HTTPS when publishing it.

The test dashboard's `#pricing` route creates test orders, shows billing history, and can simulate a credit use. Confirmation activates a simulated $299 monthly plan (1,000 credits for one calendar month) or a $799 lifetime plan. AI calls still use the configured provider key. Each checkout and simulated use accepts a unique request ID for retries. Support tickets and referral attribution are stored in the same account database; referral commissions are simulated.

Use the session token from `POST /login` or `POST /register` as a Bearer token. POST bodies use JSON. Billing amounts are in US cents, expiry timestamps in Unix seconds, and request IDs can be generated with `crypto.randomUUID()`.

| Endpoint | Input | Result |
| --- | --- | --- |
| `POST /demo-checkout` | `plan` (monthly or lifetime), `requestId` | Simulated order ID, currency and server-calculated amount |
| `POST /demo-confirm` | `order` | Activates an order owned by the signed-in account; repeating confirmation returns its current entitlement |
| `GET /billing` | — | Simulated plan, remaining credits and expiry; lifetime credits are null |
| `POST /demo-usage` | `requestId` | Records one simulated use; a repeated ID on the same order is counted once |
| `POST /change-password` | `password`, `newPassword` | Updates password and revokes the account's other sessions |
| `POST /delete-account` | `password` | Removes the account, sessions, test orders and related records |
| `GET /affiliate` | — | Referral code, registrations and simulated commission in cents |
| `POST /support-ticket`, `GET /support` | `message` on POST | Creates a ticket, or lists the account's recent tickets |

With the server running, `python3 backend/test_accounts.py` exercises registration, password change, account deletion, orders, credits, referrals and tickets with temporary accounts. The server serves portable archives from a `releases` directory alongside its database. On Linux, `bash tools/package-demo-downloads.sh /path/to/releases` builds archives from the prepared Windows distribution and matching Electron version. Mac cross-builds require separate macOS signing and installation validation before public release.

Open **Sessions** and select **Start saving locally** to record finalized turns and suggested answers. Finish the session to review the transcript, export Markdown or JSON, or generate a structured English report with local Ollama. The checkbox includes the knowledge base and job description in that local request. Sessions persist in the Electron profile's IndexedDB.

For local inference, install Ollama and run `ollama pull gemma3:4b`. Live voice transcription uses Deepgram and requires a configured key. Saved API keys use Electron safeStorage and existing plaintext keys migrate when the system credential store is available.

## 许可

Copyright (c) 2026 fufushang

项目采用 [MIT 许可证](LICENSE)。第三方组件的版权声明和许可条款见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
