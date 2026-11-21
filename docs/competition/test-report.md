# 测试报告

测试日期：2026-11-21  
测试环境：macOS arm64、Python 3.11.15、Node.js 25.8.2、Google Chrome

## 自动化结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端测试 | `cd backend && uv run pytest -v` | 24 passed |
| 前端组件测试 | `cd frontend && npm test -- --run` | 30 passed |
| TypeScript + 生产构建 | `cd frontend && npm run build` | 通过 |
| npm 依赖审计 | `cd frontend && npm audit` | 0 vulnerabilities |
| 浏览器主流程 | `cd frontend && npm run test:e2e` | 2 passed |
| 公网生产流程 | Playwright 访问 `http://124.223.49.44/` | 工作台闭环、刷新恢复和下载通过 |

## 覆盖范围

后端覆盖：

- 无密钥 Mock 模式。
- 八维画像抽取与低信息输入保持旧画像。
- 课程检索、来源、拒答、提示注入。
- 监督学习与无监督学习的短语区分。
- 六类资源、不同画像难度差异和 HTML 安全。
- 多智能体事件、单资源失败隔离。
- SQLite 持久化与 SSE 重放。
- 完整学习者 API、资源下载和评估闭环。
- OpenAI-compatible 模型协议。

前端覆盖：

- 导航壳层。
- 资源标签切换。
- Agent 完成/失败状态。
- 首页只保留一个下一步主操作，画像状态不再提前显示“已完成”。
- 主题选择、顶部状态栏和下一步提示保持同步。
- 资源、路径和评估加载失败均有可见重试入口。
- 评估未答完时明确显示剩余题数。
- 画像消息发送失败后恢复草稿，并撤销未送达气泡。
- 切换学生会二次确认，避免误清空学习进度。
- 手机端使用底部导航和横向状态胶囊。
- Playwright 完整流程：画像 → 资源 → 辅导 → 路径 → 评估结果。

## 已知警告与限制

- Playwright 运行时 Node 会输出 `NO_COLOR`/`FORCE_COLOR` 环境提示，不影响测试结果。
- Vitest 在 Node.js 25 上会输出 `localstorage-file` 环境警告，不影响测试结果。
- 真实模型端点未提供密钥，因此未验证真实模型的质量、费用和延迟。
- Playwright 自动化在桌面 Chrome 执行；另使用 390 × 844 视口完成移动端布局截图检查，尚未做真实手机验收。

## 复现

```bash
./scripts/test-all.sh
```
