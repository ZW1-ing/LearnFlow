# 部署与使用手册

## 1. 环境

- macOS / Linux / Windows WSL2
- Python 3.11+
- uv
- Node.js 20.19+
- npm
- Google Chrome（仅浏览器端到端测试需要）

## 2. 安装

```bash
cd backend
uv sync --group dev

cd ../frontend
npm ci
```

## 3. 启动

项目根目录执行：

```bash
./scripts/dev.sh
```

访问：

- `http://127.0.0.1:5173`
- `http://127.0.0.1:8000/docs`

自定义端口：

```bash
LEARNFLOW_API_PORT=8100 LEARNFLOW_WEB_PORT=5200 ./scripts/dev.sh
```

## 4. 演示路径

1. 首页选择“概念入门型”。
2. 在学习画像发送：“我零基础，想完成项目，喜欢视频，每周学6小时。”
3. 进入资源工作室，选择“神经网络”，启动生成。
4. 查看六类资源并下载其中一项。
5. 打开学习路径查看重排理由。
6. 在智能辅导提问“什么是监督学习？”并查看来源。
7. 完成五题评估并查看掌握度报告。

## 5. 运行测试

```bash
./scripts/test-all.sh
```

## 6. 生成提交包

```bash
./scripts/package-submission.sh
```

输出：

- `submission/LearnFlow-A3/`
- `submission/LearnFlow-A3.zip`

脚本排除 Git、虚拟环境、依赖目录、缓存、运行数据和 `.env`。

## 7. 常见问题

### 页面显示“后端尚未连接”

确认 API 健康检查：

```bash
curl http://127.0.0.1:8000/api/health
```

### 浏览器测试找不到 Chrome

安装 Google Chrome，或将 `frontend/playwright.config.ts` 的 `channel` 改为已安装的 Chromium。

### 需要重置演示数据

停止服务后删除：

```bash
rm -f backend/data/runtime/learnflow.sqlite3
```

该操作仅删除本地演示运行记录，不修改课程知识库。
