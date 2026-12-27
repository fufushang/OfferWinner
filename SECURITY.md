# OfferWinner 开源发布与私有部署

发现安全问题请通过维护者私密渠道反馈。只使用虚构数据描述受影响版本和操作步骤。不要将可用凭据、截图、录音、账户、支付或简历材料发到公开问题中。

## 从源码运行

使用 Node.js 24，执行 `npm ci`、`npm test` 和 `npm start`。首次启动或打包时 Electron 可能下载运行时。桌面端默认连接公开 API 域名。要使用自建服务，启动前显式指定 `INTERVIEW_ACCOUNT_ORIGIN`。除本机回环地址外，只接受 HTTPS 源。不同服务源对应不同登录令牌和资料分区，请在切换前备份账户资料。

在 Windows 上，本机管理员可在当前用户的 `%LOCALAPPDATA%\OfferWinner\private\desktop.json` 存放兼容旧服务的配置。该文件只允许包含服务地址与安装路径，不要存放 API 密钥。示例结构如下。

```json
{
  "defaultOrigin": "https://api.offerwinner.com",
  "accountOrigin": "https://legacy.example.invalid",
  "roots": ["D:\\Example\\OfferWinner"]
}
```

只有源码根目录或已打包程序所在目录与 roots 中的绝对路径相同且 defaultOrigin 匹配时才读取覆盖值。显式环境变量和独立测试配置优先。不要从不受信任的来源复制该配置。更换安装目录时，先核实账户服务地址再登录。

## 公开页面与私有资料

公开模板没有真实收款功能。个人收款码、客服码、收款人、邮件地址、社区邀请和站点校验信息需要独立配置。公开仓库不保存这些资料。公开页面仍保留 OfferWinner 的域名、品牌、演示视频、示例题库和商业功能源代码。

部署时，在仓库外创建仅授权人员可读的目录，放入 `wechat-contact.png`、`wechat-payment.png` 及 `site.json`。以下为虚构示例，所有字段都应替换。

```json
{
  "legacy": "legacy.example.invalid",
  "chinese": "support-cn@example.invalid",
  "english": "support-en@example.invalid",
  "community": "https://discord.gg/example",
  "recipient": "示例收款人",
  "contact": "示例客服",
  "verification": [
    ["baidu-site-verification", "example"],
    ["bytedance-verification-code", "example"]
  ]
}
```

从 Git 检出目录执行 `npm run site:private -- <私有目录> <新的仓库外输出目录>`。命令生成网站、静态素材和部署配置，保留原有路由及文件名，不会发布。将 ACCOUNT_WEB_ROOT 指向导出的根目录。部署配置单独安装，禁止把整个导出目录、私有目录或 Git 仓库直接设为静态服务器根目录。上线前检查 HTTPS 主机、证书、收款人和二维码。站点部署之后，访客仍然可以看到页面所展示的联系方式等内容。

## 提交和打包

1. 执行 `git add` 后运行 `npm run audit:release`，检查暂存区文件名、密钥格式、认证链接及部署地址。扫描器只输出路径和类别，不检查任意 Git 历史，也不能识别所有密钥、图片或音轨内容。
2. 运行 `npm audit` 和 `npm test`。安全检查不等同于代码审计。升级 Electron 后，在 Windows 运行 `node tools/check-window-protection.cjs` 和 `node tools/run-electron.cjs tools/check-audio-isolation.cjs`。后者只用生成的音频和本机握手，不访问供应商。
3. 桌面打包使用 package.json 的 build.files 白名单。新增运行文件时同步更新清单。不要随安装包分发 .env、后端部署配置、测试账户、浏览器配置或日志。保留两份许可文件。
4. 需要真实服务的开发验收脚本必须使用专门的虚构测试账号。OFFERWINNER_QA_PROFILE 应指向独立测试目录，包含测试专用的 settings.json 和 Local State。需要代理的测试另设 IA_ACCEPTANCE_PROXY，只允许回环 HTTP 代理。截图证据和临时目录须位于仓库外，完成后清理。不要使用日常账户资料。
5. 若密钥确曾对外泄露，先在服务商处撤销或轮换，再处理仓库历史和其他副本。不要将旧备份目录作为新仓库推送。
