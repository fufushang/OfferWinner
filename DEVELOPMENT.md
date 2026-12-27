# OfferWinner developer notes

[简体中文](README.md) · [English](README.en.md)

## Account and upgrade behavior

The desktop client stores its 30-day session token using the OS credential store. Signing out revokes the session and closes the workspace. Practice history, API credentials, voice profiles, templates and documents are scoped to the service origin and immutable account ID. These are application-level boundaries. People sharing an OS login may still have access to the files.

When upgrading, keep the existing account signed in through the first launch. The authenticated owner can import recordings tagged to that account, preparations and uniquely linked résumés. Shared, unowned or ambiguous material stays in the original profile and must be re-imported manually. Re-enter older API credentials and free-form instructions. Deploy the account service with `accountId` support before distributing this client.

## Service configuration

The [client configuration](src/shared/beta.json) selects the default account service and managed AI mode. Set `INTERVIEW_ACCOUNT_ORIGIN` before launching to connect to your own HTTPS service. For local development with your own provider credentials, set `INTERVIEW_MANAGED_AI=0`. See [backend setup](backend/BETA.md) and [release security](SECURITY.md) for configuration and isolation details.

### Coding and session review

- In self-configured mode, enter the appropriate provider key in the desktop settings. Windows can recognize text locally before sending it to a model. Check the selected screenshot input mode before submitting. A follow-up may include the earlier screenshot and answer. Use **New question** to start over.
- Local vision requires a running Ollama service and an installed vision model. For example, `ollama pull gemma3:4b` downloads a model. Live voice transcription still requires a transcription service.
- Saved sessions use IndexedDB in the Electron profile. From **Sessions**, review the timeline or export Markdown or JSON. AI reviews can include selected background materials. Check the destination before sending.

## Account and billing demo

The demo endpoints simulate orders and credit use against a test database. The monthly fixture costs $299 and grants 1,000 simulated credits for one calendar month. The lifetime fixture costs $799. These are test values. Demo orders do not unlock hosted AI access. For payment integration tests, see the [Paddle sandbox](backend/PADDLE.md).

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

Run `python3 backend/test_accounts.py` against an isolated local test instance. The script creates temporary accounts and exercises billing, referrals, support and account deletion. For download packaging, see [the archive builder](tools/package-demo-downloads.sh) and [Windows release manifests](backend/windows_releases.py).
