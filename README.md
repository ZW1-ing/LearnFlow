# 知序 LearnFlow

知序 LearnFlow 是一个以个人知识管理为入口的个性化学习多智能体 Web 应用。用户先把自己的课程资料、课堂照片和笔记整理成私有知识库，再通过自然语言构建动态学习画像，由不同角色的智能体生成六类学习资源，并形成“知识采集—画像—资源—路径—辅导—评估”的闭环。

## 已实现能力

- 正式账号体系：邮箱注册、登录、登出、HttpOnly 会话 Cookie 和 scrypt 密码哈希。
- 多租户隔离：每位用户拥有独立工作空间，课程、资料、知识点、学习者、运行和资源按工作空间授权。
- 安全基线：跨站写操作检查、登录/注册限流、上传内容签名校验、工作空间存储配额和审计日志。
- 运维基线：WAL、readiness、请求 ID、自动 SQLite 备份、Nginx 限流和安全响应头。
- 个人知识工作台：用户自建知识文件夹、资料统计、最近添加、常用标签与全局知识搜索。
- 个人资料入库：PDF、PPTX、DOCX、Markdown、TXT、图片和快速笔记，单文件上限 25 MB。
- 学习通扫码导入：课程、文件夹和文档资料按课程映射到个人知识库；视频仅保留原链接。
- ZIP 备用导入：安全校验压缩包后预览并导入课程资料，不依赖在线学习通会话。
- 文本解析与知识片段：Markdown/TXT/PDF/Office 文本提取、图片 OCR 降级、摘要、标签和知识片段切分。
- 课程知识空间：上传资料、查看知识片段、预览图片、读取原始文件，并支持确认后删除。
- 对话式八维画像：先修知识、学习目标、认知风格、薄弱点、资源偏好、学习节奏、编程基础、兴趣方向。
- 显式多智能体状态图：编排、课程分析、资源规划、六类资源智能体、质检和最终运行状态均有可重放事件。
- 六类可下载资源：讲解文档、思维导图、分层练习、代码实验、演示课件、动画微课。
- 个人资料驱动生成：资源工作室选择个人课程，读取该课程知识片段，并在六类资源中展示“知识来源”。
- 个性化学习路径：根据目标和薄弱点重排节点，并给出资源媒介与推荐理由。
- 有依据的智能辅导：课程知识库检索、来源展示、低证据拒答、提示注入拦截。
- 学习评估闭环：五道课程题由后端评分，掌握度回写画像。
- 离线完整演示：没有 API Key 时自动使用确定性 Mock 模型。
- 真实模型适配：支持 OpenAI-compatible JSON Chat Completions 接口。

## 快速启动

环境要求：

- Python 3.11+
- Node.js 20.19+
- `uv`
- npm
- 运行端到端测试时需安装 Google Chrome

```bash
cd backend
uv sync --group dev

cd ../frontend
npm ci

cd ..
./scripts/dev.sh
```

打开：

- Web：<http://127.0.0.1:5173>
- API 健康检查：<http://127.0.0.1:8000/api/health>

## 测试

```bash
./scripts/test-all.sh
```

## 公网部署

仓库包含 Nginx、systemd 与远程发布脚本。生产构建默认使用同源 `/api`，不会请求访客电脑的 `127.0.0.1`。

```bash
DEPLOY_HOST=124.223.49.44 DEPLOY_USER=root ./scripts/deploy-remote.sh
```

详见 [公网部署说明](deploy/README.md)。

当前自动化验证包括：

- 后端单元与 API 测试。
- 前端组件测试、TypeScript 检查和 Vite 生产构建。
- Playwright + Google Chrome 完整主流程测试。
- npm 依赖审计。

## 真实模型配置

默认无需密钥。需要启用兼容模型时：

```bash
export LEARNFLOW_MODEL_API_KEY='...'
export LEARNFLOW_MODEL_BASE_URL='https://your-openai-compatible-endpoint.example/v1'
export LEARNFLOW_MODEL_NAME='4.0Ultra'
./scripts/dev.sh
```

也可参考 [.env.example](.env.example) 配置。密钥只由后端读取，不得写入前端或提交到仓库。

学习通连接器默认关闭。启用前生成 32 字节密钥并同时配置：

```bash
export LEARNFLOW_CHAOXING_ENABLED=true
export LEARNFLOW_CONNECTOR_KEY="$(openssl rand -base64 32)"
```

学习通采用 App 扫码授权，不保存账号密码。二维码 5 分钟有效，连接会话最多保留 24 小时；用户可随时断开。

> 当前提交环境没有真实模型密钥，因此真实模型的回答质量、费用和延迟尚未进行线上验收。完整演示以 Mock 模式为准。

## 架构

```text
React/Vite
   │ REST + 可重放 SSE
   ▼
FastAPI
   ├─ SQLite Repository
   ├─ Personal Knowledge Store
   │  ├─ Courses / Assets / Notes
   │  ├─ Text and OCR Ingestion
   │  └─ Knowledge Chunks / Search
   ├─ Learning Connector
   │  ├─ Chaoxing QR session / encrypted cookie vault
   │  ├─ Preview / folder mapping / persistent import jobs
   │  └─ Document-only import / video links / safe ZIP fallback
   ├─ LearningGraph
   │  ├─ Profile / Curriculum / Resource Planner
   │  ├─ Document / MindMap / Quiz / CodeLab / Slides / Animation
   │  ├─ Review / Path / Tutor / Assessment
   ├─ KnowledgeBase（中文 n-gram + 短语边界/否定前缀）
   ├─ SafetyService
   └─ ModelGateway
      ├─ MockProvider（默认）
      └─ OpenAICompatibleProvider
```

详细内容见 [系统规格](docs/superpowers/specs/2026-11-20-a3-personalized-learning-multi-agent-design.md) 和 [架构说明](docs/competition/architecture.md)。

## 项目结构

```text
backend/                  FastAPI、智能体、课程知识库和测试
frontend/                 React 学生端和浏览器测试
docs/competition/         参赛技术文档
docs/superpowers/         产品规格与实施计划
scripts/                  启动、测试和打包脚本
```

## 已知边界

- 已实现账号和单节点多工作空间隔离；尚未启用邮箱验证、找回密码、密码修改和多因素认证。
- 《人工智能导论》作为带初始资料的知识文件夹，用户可以创建、重命名和管理自己的知识文件夹。
- 学习通资料需要用户主动上传或通过自己导出的文件导入，不实现账号代登录和后台抓取。
- 资源工作室已支持从所选个人课程读取知识片段并展示来源；更大规模资料的向量检索和资料级来源跳转仍可扩展。
- 未实现教师管理后台、大视频上传和云对象存储迁移。
- 动画微课为可播放 HTML/SVG 动画，不是高成本长视频。
- 真实模型适配器已有自动化协议测试，但没有可用密钥进行线上质量评估。
- 学习路径已具备动态重排逻辑，更细粒度的实时轨迹推荐仍可扩展。
- 当前部署为 SQLite 单节点架构；高并发生产环境应迁移 PostgreSQL、Redis 和独立任务 worker。
- 正式 HTTPS、域名证书和大陆 ICP 备案仍取决于正式域名。

## 参赛文档

- [赛题需求映射](docs/competition/requirements.md)
- [系统架构](docs/competition/architecture.md)
- [测试报告](docs/competition/test-report.md)
- [安全与生产基线](docs/competition/security.md)
- [部署手册](docs/competition/deployment.md)
- [AI Coding 工具说明](docs/competition/ai-coding-statement.md)
- [第三方许可证](docs/competition/third-party-licenses.md)
- [7 分钟演示视频脚本](docs/competition/demo-video-script.md)
