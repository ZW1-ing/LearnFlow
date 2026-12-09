# 公网部署

目标服务器：`124.223.49.44`

## 架构

- Nginx：监听公网 80 端口，启用 HTTPS 后同时监听 443，提供 `frontend/dist`。
- Nginx：将 `/api/` 反向代理到 `127.0.0.1:8000`，支持 SSE。
- systemd：托管 FastAPI，单进程运行。
- 持久数据：`/var/lib/learnflow/learnflow.sqlite3`。
- 每日备份：`/var/backups/learnflow/`，默认保留 14 天。
- 发布目录：`/opt/learnflow/releases/<timestamp>`。
- 当前版本：`/opt/learnflow/current` 符号链接。
- 学习通连接器：FastAPI 单进程内的持久化任务执行器，默认关闭。

## 前置条件

服务器需允许 SSH 登录，并满足以下任一条件：

- 直接使用 `root` 登录。
- 使用具备免密 `sudo` 权限的云服务器账号。

服务器安全组或实例防火墙需开放 TCP 80；启用 HTTPS 时同时开放 TCP 443。若使用域名，后续再把 Nginx `server_name` 更新为域名。

## 本机部署

```bash
DEPLOY_HOST=124.223.49.44 \
DEPLOY_USER=root \
DEPLOY_SSH_KEY="$HOME/.ssh/id_ed25519" \
./scripts/deploy-remote.sh
```

首次部署建议保留完整测试：

```bash
DEPLOY_USER=root ./scripts/deploy-remote.sh
```

测试已单独完成时可跳过：

```bash
DEPLOY_SKIP_TESTS=1 DEPLOY_USER=root ./scripts/deploy-remote.sh
```

## 验证

```bash
curl http://124.223.49.44/healthz
curl http://124.223.49.44/api/health
curl http://124.223.49.44/api/health/ready
```

浏览器访问：

```text
http://124.223.49.44/
```

## IP 地址 HTTPS

站点使用 Let's Encrypt 的 IP 地址短期证书，证书名为 `learnflow-ip`。HTTP 和 HTTPS 同时提供服务，HTTP 验证路径也供自动续期使用，不设置全站跳转。

TLS 配置、证书和验证目录保存在 release 之外，后续正常发布会继续使用它们：

- `/etc/learnflow/nginx-tls/listen.conf`：Nginx 的 443 监听和证书路径，由主配置的 `include /etc/learnflow/nginx-tls/*.conf` 引入。
- `/etc/letsencrypt/`：证书、私钥、ACME 账号及续期配置。
- `/var/lib/learnflow-acme/.well-known/acme-challenge/`：公开 HTTP 验证文件。它独立于权限为 `0750` 的应用数据目录，避免给 Nginx 开放应用数据访问权限。
- `/opt/learnflow-certbot/`：独立 Python 虚拟环境，使用 Certbot `5.11.0`，不依赖业务虚拟环境。
- `/etc/letsencrypt/renewal-hooks/deploy/learnflow-nginx.sh`：续期成功后检查并重载 Nginx。
- `learnflow-cert-renew.timer`：每日 00:00 和 12:00 检查续期，随机延迟最多 30 分钟。

首次配置时，先部署本仓库的 Nginx 模板，确认包含上述 TLS `include` 和 ACME `location`，再执行以下步骤。已有站点修改主配置前，先备份 `/etc/nginx/conf.d/learnflow.conf`；任何修改必须先通过 `sudo nginx -t`，再执行 `sudo systemctl reload nginx`。

安装独立 Certbot 环境（服务器须已有 `python3-venv`）：

```bash
sudo install -d -m 755 /etc/learnflow/nginx-tls \
  /var/lib/learnflow-acme/.well-known/acme-challenge
sudo python3 -m venv /opt/learnflow-certbot
sudo /opt/learnflow-certbot/bin/pip install --index-url https://pypi.org/simple certbot==5.11.0
```

先放一个临时文件，并从服务器外部访问对应 URL，确认返回文件内容而非首页，再删除。验证路径通过后先测试签发：

```bash
sudo /opt/learnflow-certbot/bin/certbot certonly \
  --webroot --webroot-path /var/lib/learnflow-acme \
  --ip-address 124.223.49.44 --cert-name learnflow-ip \
  --preferred-profile shortlived --agree-tos --non-interactive \
  --register-unsafely-without-email --dry-run
```

测试成功后，去掉 `--dry-run` 执行一次正式签发。确认 `/etc/letsencrypt/live/learnflow-ip/fullchain.pem` 和 `privkey.pem` 都存在后，再创建监听配置：

```bash
sudo tee /etc/learnflow/nginx-tls/listen.conf >/dev/null <<'EOF'
listen 443 ssl default_server;
ssl_certificate /etc/letsencrypt/live/learnflow-ip/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/learnflow-ip/privkey.pem;
ssl_protocols TLSv1.2 TLSv1.3;
EOF
sudo nginx -t && sudo systemctl reload nginx
```

如果检查失败，删除新建的 `listen.conf` 后重新检查，保留可用的 HTTP 服务。不要安装未签发证书引用的配置。

安装续期钩子与定时任务。将本仓库的 `deploy/learnflow-cert-renew.service` 和 `deploy/learnflow-cert-renew.timer` 上传至服务器当前目录后执行：

```bash
sudo install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
sudo tee /etc/letsencrypt/renewal-hooks/deploy/learnflow-nginx.sh >/dev/null <<'EOF'
#!/bin/sh
set -eu
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
EOF
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/learnflow-nginx.sh
sudo install -m 644 learnflow-cert-renew.service learnflow-cert-renew.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now learnflow-cert-renew.timer
sudo /opt/learnflow-certbot/bin/certbot renew --cert-name learnflow-ip \
  --dry-run --run-deploy-hooks --no-random-sleep-on-renew
```

IP 证书有效期约 160 小时，必须保留续期任务和公网 80 验证路径。排查时检查证书、定时器及 HTTPS；`curl` 不应使用 `-k` 绕过证书验证：

```bash
sudo openssl x509 -in /etc/letsencrypt/live/learnflow-ip/fullchain.pem \
  -noout -issuer -dates -ext subjectAltName
systemctl list-timers --all learnflow-cert-renew.timer
sudo journalctl -u learnflow-cert-renew.service --since '7 days ago'
curl --fail https://124.223.49.44/healthz
curl --fail https://124.223.49.44/api/health/ready
```

2026-12-09 已完成正式签发、Nginx 443 配置和公网 HTTPS 验证，含 Nginx 重载钩子的模拟续期也已通过。证书包含 `IP Address:124.223.49.44`，首次到期时间为 `2026-12-16 02:31:24 UTC`。HTTPS 调整前的主配置备份为 `/etc/learnflow/learnflow.nginx-before-https.20261209T112906Z.conf`。仅回退本次 TLS 配置时，先删除 `listen.conf`，恢复这份主配置，通过 `nginx -t` 后重载 Nginx；证书及验证目录可以保留。

## 更新与持久化

- 每次部署创建新 release，并切换 `current` 符号链接。
- SQLite 数据不随 release 更新。
- systemd 环境文件：`/etc/learnflow/learnflow.env`。
- 模型密钥只写入服务器环境文件，不进入发布包。
- 在已配置 HTTPS 的站点启用学习通连接器：用 `sudoedit /etc/learnflow/learnflow.env` 将 `LEARNFLOW_CHAOXING_ENABLED` 改为 `true`。如果尚无 `LEARNFLOW_CONNECTOR_KEY`，用 `openssl rand -base64 32` 生成密钥并填入该文件；已有密钥应继续使用。保存后重启服务：

```bash
sudo systemctl restart learnflow
```

- 启用后，所有已登录的知序用户均可生成自己的二维码，用本人学习通账号授权，无需配置账号名单。
- 连接器密钥必须保留在服务器密钥管理或备份中；修改密钥会使旧的学习通会话失效，但已导入资料不受影响。
- Nginx 仅对 ZIP 预览接口放宽到 260 MB；普通资料上传仍受 30 MB 请求上限和 25 MB 业务上限约束。
- `learnflow-backup.timer` 每日执行 SQLite 在线备份并检查完整性。
- HTTPS 启用前，会话 Cookie 不会带 `Secure`；正式账号请通过已配置 TLS 的 HTTPS 地址访问。
