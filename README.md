<p align="center">
  <img src="build/icon.png" width="84" alt="OfferWinner">
</p>
<h1 align="center">OfferWinner</h1>
<p align="center"><strong>面试时练习讲清思路，笔试时用样例验证解法。</strong></p>
<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
<p align="center">
  <a href="https://offerwinner.com/">官网</a> ·
  <a href="https://offerwinner.com/#download"><strong>下载 Windows x64 版</strong></a> ·
  <a href="https://offerwinner.com/manual">使用手册</a> ·
  <a href="LICENSE">MIT 许可</a>
</p>

OfferWinner 是一款开源的桌面 AI 面试练习工具。你可以结合简历和岗位描述练习项目追问，也可以粘贴编程题、查看解题思路，再用边界样例检查代码。练习结束后，可以回看转写和回答建议，找出下一轮要改进的地方。

## 工作区演示

<table>
  <tr>
    <th width="46%">面试 · 订单超时后怎样避免重复下单？</th>
    <th width="54%">笔试 · 数组全是负数时，最大子数组和是多少？</th>
  </tr>
  <tr>
    <td valign="top"><img src="media/readme/interview-zh.png" width="100%" alt="面试工作区展示幂等键、唯一约束和请求重试的回答要点"></td>
    <td valign="top"><img src="media/readme/coding-zh.png" width="100%" alt="笔试工作区展示最大子数组和的 Python 实现、复杂度与答案校验入口"></td>
  </tr>
</table>

<details>
<summary>查看控制台、面试准备和快捷键入口</summary>

![OfferWinner 中文控制台，包含面试、笔试、我的资料、会话记录和音频设置](media/readme/dashboard-zh.png)

</details>

以上截图来自 Windows 客户端，使用演示账号和示例问答。点击图片可查看大图。

## 主要功能

| 场景 | 可以做什么 |
| --- | --- |
| 面试准备 | 导入 PDF、DOCX 或文本简历，为不同公司和岗位分别选择简历、填写岗位要求。 |
| 语音练习 | 分别转写麦克风和系统声音，核对和编辑识别到的问题。电话免提模式支持标注说话人。 |
| 回答与追问 | 根据当前问题、近期对话和选定资料生成回答提纲。遇到追问时，可以在同一轮对话里补充约束。 |
| 编程笔试 | 粘贴题目或一次提交最多 3 张截图，选择编程语言，查看代码与复杂度。支持的题型可运行样例校验。 |
| 会话复盘 | 开启本地保存后，按时间回看问答、生成 AI 复盘，或导出 Markdown 和 JSON。 |

## 安装 Windows 版

前往 **[官网下载页](https://offerwinner.com/#download)**，或选择下面任意一种方式。使用安装包或便携版无需安装 Node.js。

| 下载方式 | 安装步骤 |
| --- | --- |
| **[EXE 安装包（推荐）](https://offerwinner.com/downloads/windows-setup.exe)** | 双击 `OfferWinner-Setup.exe`，按提示安装，然后从开始菜单打开 OfferWinner。 |
| [ZIP 便携版](https://offerwinner.com/downloads/offerwinner.zip) | 右键选择「全部解压」，打开解压目录中的 `OfferWinner.exe`。请保留同目录的其他文件。 |

当前 Windows 安装包和便携版均未签名。遇到系统提示时，请先核对下载来源，并参阅[安装与安全提示](https://offerwinner.com/manual#windows-security)。

## 第一次练习

1. 启动后选择 **登录或注册**，按提示选择角色和转写语言。
2. 在 **首页 → 面试** 选择 **不使用音频**，点击 **开始面试**。先用文字试一道题，无需开启麦克风。
3. 输入“为什么订单系统要用幂等键？”，按 <kbd>Ctrl</kbd> + <kbd>Enter</kbd>。接着追问“如果同一个键对应不同的商品呢？”，观察回答如何处理新增条件。
4. 想练习口述时，先在 **音频与设备** 分别测试麦克风和系统声音。想针对简历练习时，在 **我的资料** 导入简历，再到 **面试准备** 关联目标岗位。

**试一道笔试题**　从首页点击 **开始笔试**，粘贴“求非空连续子数组的最大和”。用 `[-2, 3, -1, 4, -5]` 和 `[-5, -2]` 检查解法，预期结果分别为 `6` 和 `-2`。第二组能帮你发现把初始值设成零的错误。

| Windows 默认快捷键 | 操作 |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>H</kbd> | 截取所选屏幕，加入待提交队列 |
| <kbd>Ctrl</kbd> + <kbd>Enter</kbd> | 提交当前问题或截图 |
| <kbd>Ctrl</kbd> + <kbd>G</kbd> | 开始新问题，清除上一题的截图和回答上下文 |

## 服务与隐私

- 客户端默认连接 [OfferWinner 托管服务](https://offerwinner.com/pricing)。使用托管 AI 需要相应的试用或付费权限。MIT 许可不包含模型调用额度。
- 仅在获得参与者同意且面试或考试规则允许时录音、截屏或使用 AI。根据配置，音频、截图、对话及选定资料可能发送给托管服务或模型提供商。提交前请移除敏感内容。
- 会话可以保存在本机。生成 AI 复盘时，相关会话内容会发送给所选服务。共用同一操作系统账号的人员可能也能访问本机文件。

## 从源码运行

建议使用 **Node.js 24**，最低版本为 22.16。安装 [Git](https://git-scm.com/downloads) 和 [Node.js](https://nodejs.org/en/download) 后，在终端执行以下命令。

```sh
git clone https://github.com/fufushang/OfferWinner.git
cd OfferWinner
npm ci
npm test
npm start
```

Windows 下安装依赖后也可以双击 `Start.cmd`。运行 `npm run portable` 可在 `dist/` 生成便携版。首次启动或打包时可能需要联网下载 Electron。

仓库包含 [Electron 桌面端](src/)、[Python 账户服务](backend/) 和[网站](website/)。自建服务或参与开发时，请查阅[开发与升级说明](DEVELOPMENT.md)、[账户服务配置](backend/BETA.md)、[支付沙箱](backend/PADDLE.md)和[安全发布指南](SECURITY.md)。

## 许可与贡献

由 [fufushang](https://github.com/fufushang) 维护，采用 [MIT 许可证](LICENSE)。第三方组件的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。欢迎阅读[贡献指南](CONTRIBUTING.md)并[提交问题](https://github.com/fufushang/OfferWinner/issues)。

## 社区友链

[LINUX DO](https://linux.do/)
