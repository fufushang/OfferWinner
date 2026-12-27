# 桌面助手工程约定

- 沿用 Electron、原生 HTML/CSS/JavaScript 和 Node.js 内置模块。模型接入复用现有 provider 与流式请求实现，避免引入重型前端框架或第三方 AI SDK。
- 主进程管理窗口、快捷键、文件和密钥。保留 contextIsolation，禁用 nodeIntegration，preload 仅暴露有明确用途的 IPC 方法。新增 IPC 校验来源及参数；密钥、截图、简历与转写内容禁止写入调试日志。
- 会话使用带 schemaVersion 的本地 JSON，包含 id、mode、startedAt、endedAt 和按时间排列的事件。事件分别记录 timestamp、source、speaker、type 与 text。source 区分 microphone 与 system，speaker 允许未知。问答使用稳定标识关联。存储更新应支持原子写入和旧版本读取。
- 每个阶段运行 npm test，新增行为补充回归测试。窗口保护和音频权限还需在目标系统验证。每个通过测试的阶段独立提交。
