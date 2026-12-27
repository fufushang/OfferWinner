# Paddle 本地沙盒

仅用于测试。独立入口绑定 127.0.0.1:18746，数据库在用户目录的 `.interview-paddle-sandbox/sandbox.sqlite3`。不要设置 ACCOUNT_DB 或 ACCOUNT_PUBLIC_ORIGIN。普通 server.py 不注册沙盒接口。请用测试用户，避免复用正式账号密码。

## 准备

1. 登录 [Paddle Sandbox](https://sandbox-vendors.paddle.com/)，在 Checkout 设置中将 [Default payment link](https://developer.paddle.com/build/transactions/default-payment-link/) 设为 `http://localhost:18746/en/pricing`。
2. 给 Interview Assistant 配置三条不同的有效一次性 USD Price，数量固定为 1，税额另计（external），不使用地区改价、可叠加的优惠券或自动续费。建议 2 小时 19.99 美元，30 天 79.99 美元，90 天 179.99 美元。保存三条 pri_ 标识。
3. 在开发者工具中使用沙盒客户端令牌及沙盒 API key。后端需要读取价格、创建和读取交易、读取调整记录的权限。不要在聊天、源码、命令历史或截图中保存 API key。
4. 在项目根目录交互运行 `python backend/paddle_sandbox.py`，根据提示依次输入沙盒 API key、客户端令牌、月卡、季卡和 2 小时价格 ID。也支持进程环境变量 PADDLE_SANDBOX_API_KEY、PADDLE_SANDBOX_CLIENT_TOKEN、PADDLE_SANDBOX_MONTHLY_PRICE、PADDLE_SANDBOX_QUARTERLY_PRICE、PADDLE_SANDBOX_PASS2H_PRICE。改价时创建新价格，更新对应 ID 后重启，刷新页面。旧订单保留原金额及价格 ID。

## 双市场分销验收

仅使用沙盒。可在项目外的用户目录 `.interview-paddle-sandbox/sandbox.env` 中存放沙盒变量，每行一个 `名称=值`，进程环境变量优先。也可按原有方式在本地终端交互输入，无需写入文件。请保护配置文件的访问权限。未指定价格 ID 时从历史 sandbox.sqlite3 的最近有效订单读取各档 ID，启动时重新核验。不会读取正式凭据。

在项目根目录使用 PowerShell 运行以下命令，选择独立的 affiliate-qa.sqlite3 验收库，不写入原有沙盒账本。

```powershell
$env:PADDLE_SANDBOX_AFFILIATE_QA='1'
python -B backend/paddle_sandbox.py
```

1. 准备三个独立浏览器会话。推广者访问 http://localhost:18746/en/affiliate ，注册后选 YouTube 和 US 并生成链接。在买家会话中打开，核实邀请码与 International 市场后注册。注册市场固定，切换界面语言不变更购买地区。跨市场推广可在同一推广账号中切换 CNY 与 USD 钱包。
2. 只在标有 Sandbox 的收银台使用 Paddle 官方测试卡。月卡首单税前 71.99 美元，佣金 21.60 美元。季卡首单税前 161.99 美元，佣金 48.60 美元。不同套餐的首购需用不同新账号。复购按原价计算。未完成首购时保留原套餐的折扣交易，关闭收银台不会自动取消订单。
3. 测试管理员先在此沙盒注册密码账号，再在同机另一 PowerShell 窗口设置 `$env:ACCOUNT_DB="$HOME\.interview-paddle-sandbox\affiliate-qa.sqlite3"` 并运行 `python -B backend/server.py --admin grant-local --email admin@example.com`，邮件地址换成实际测试管理员。不要在启动沙盒的窗口设置 ACCOUNT_DB。
4. 在 /admin 的佣金结算中选海外 USD。检查买家订单号、30 天冻结、渠道和复购。拒付或退款只调佣金，会员权益退款仍需单独核对。已审通过的退款按不含税的金额冲回。USD 的 PayPal / Wise 仅为申请资料和人工回执登记，不连接打款服务。
5. 本机无需暴露公网端口。后台查单和调整同步独立工作。可选的 POST /paddle/webhook 用 PADDLE_SANDBOX_WEBHOOK_SECRET 验签，仅唤醒复查。仅使用来自已核验交易的金额记账。外部接口异常、调整超过单页或存在待核准退款时应复核后再结算。

### 离线浏览器回归

`node tools/check-partners.cjs` 和 `node tools/check-partners.cjs --edge` 使用临时库、本地 Paddle 响应和测试收银台替身。只在测试夹具中前移订单时间。测试覆盖首购、渠道、双币账本、提现、审核、模拟回执及刷新，不代表 Paddle 真实沙盒已经完成交易。

## 验收

- 打开 [本地英文定价](http://localhost:18746/en/pricing)，确认有 Sandbox 标记，注册或登录本地测试用户。若要从桌面端验证，用独立测试配置启动开发客户端，将 INTERVIEW_ACCOUNT_ORIGIN 设为 http://localhost:18746。
- 购买月卡，使用 [Paddle 测试卡](https://developer.paddle.com/build/tools/sandbox/) 4242 4242 4242 4242、未来有效期和三位测试安全码。仅在沙盒中使用。成交后核对 [账户](http://localhost:18746/en/my-account) 的套餐、到期时间和历史。新用户增加 30 天，再买季卡顺延 90 天。刷新不会重复开通。
- 关闭未付款的收银台，确认权益不变。付款后关闭页面或重启服务，验证后台仍能从 SQLite 恢复待处理订单。测试期间保持服务运行。
- 后端通过 sandbox-api.paddle.com 查询交易，无需对公网开放回调。只有已完成且全额扣款、订单标识、币种、数量和价格均匹配的交易才生效。前十分钟每 5 秒安排复查，随后逐步降低频率。取消订单和需要人工核查的异常订单不会加时。此版本不自动撤销已退款或拒付的权益。
- 离线回归使用 `npm test` 以及 `python -B -m unittest discover -s backend -p test_paddle_sandbox.py`。模拟响应不能替代 Paddle 后台实际测试交易。

## 正式支付

在生产服务的受保护环境文件中设置 PADDLE_LIVE_ENABLED=1、PADDLE_LIVE_API_KEY、PADDLE_LIVE_CLIENT_TOKEN、PADDLE_LIVE_MONTHLY_PRICE、PADDLE_LIVE_QUARTERLY_PRICE、PADDLE_LIVE_PASS2H_PRICE。仅在 https://offerwinner.com/en/pricing 启用。正式 API 只需读取价格、创建和读取交易。商品初始化另需商品和价格读写权限。密钥到期前请在后台轮换并重启服务。关闭开关前先核对待处理交易，避免中断查单。

2 小时 USD 19.99，30 天 USD 79.99，90 天 USD 179.99。更改定价时同步调整 LIVE_AMOUNTS、英文定价页及其结构化数据和测试，用新价格 ID 发布。正式订单表为 paddle_live_orders，按交易号关联 access_audit。状态 review 需要人工核查。使用服务端定期查单，不依赖浏览器回调。退款和拒付需人工核对并调整权益。

## 正式支付钉钉提醒

仅正式服务读取受保护的 DINGTALK_WEBHOOK 与 DINGTALK_SECRET。使用钉钉加签机器人，群成员可以看到完整账号邮箱、套餐、税前美元价格、订单尾号、核验时间及结果。成功、失败和已付款待核查的消息在发送时按订单所属账号 ID 查询登录邮箱，不使用收银台填写的邮箱。通知队列和日志不额外存储邮箱。请勿把机器人地址、密钥或签名写入日志。替换凭据后重启服务。

后端通过 Paddle API 查单，浏览器付款事件只触发提前查单。每笔交易成功开通后发一条成功消息，已完成但无法开通时发待核查消息。每次 error、canceled、dropped 付款尝试按 payment_attempt_id 去重，允许同一订单失败后再付款。关闭窗口、未付款草稿和等待 3DS 验证不视为失败。

发送队列与订单变更在同一个 SQLite 事务中写入。查询积压可用 `SELECT count(*),max(attempts) FROM paddle_alerts WHERE sent IS NULL;`。独立线程按退避时间重试，最长间隔一小时。钉钉确认前网络中断可能导致重复送达。群机器人接口成功不代表手机已读或一定弹窗。

### 三档价格切换

部署前请创建三个一次性 USD 价格，核对金额、税费模式及各档 ID 后与代码一同切换。2 小时包需要新的价格 ID，不要覆盖原价格。5 小时包停止新购，历史订单仍按下单时的权益处理。未配置三个不同 ID 时正式支付启动校验会失败。切换前处理未支付的旧首购折扣订单，避免原预留优惠阻止新订单。已支付历史订单按创建时的价格核验。小时包叠加，计时按会话进行，购买天卡后暂存已购时长，天卡到期后恢复。
