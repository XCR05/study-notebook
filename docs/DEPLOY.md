# 云端部署指南

本指南把「学习笔记本」部署成一个真正可公网访问、数据存云数据库的网站。

推荐路线：

1. **Render + Neon**：免费额度，最省事（Web 服务 + 托管 PostgreSQL）
2. **Railway**：一键加 PostgreSQL，适合快速上线
3. **国内云服务器 + Docker Compose + Nginx/Caddy**：数据可控，适合长期使用

---

## 0. 部署前检查

- [ ] 代码已推到 GitHub（`.env` 不会被提交）
- [ ] 至少准备一个访问密码 `APP_PASSWORD`
- [ ] 生成随机 `JWT_SECRET`
- [ ] 有 PostgreSQL 连接串，或准备使用平台自带数据库
- [ ] 决定 AI 是否启用（可选，`AI_API_KEY`）

生成密钥：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 一、Render + Neon（推荐，免费起步）

### 1. 创建云 PostgreSQL（Neon）

1. 注册 [Neon](https://neon.tech/)。
2. New Project → 选择离你近的区域（如 Singapore / US East）。
3. 复制 **Connection string**，形如：

```
postgresql://neondb_owner:xxxxx@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

4. 保存好这个 `DATABASE_URL`。

> Neon 免费层有存储和计算时间限制；长期使用可升级。也可以用 Supabase：
> Supabase → Project Settings → Database → Connection string（URI）。

### 2. 在 Render 创建 Web Service

方式 A：用仓库里的 `render.yaml`

1. 打开 [Render Dashboard](https://dashboard.render.com/) → New → **Blueprint**。
2. 选择 GitHub 仓库，Render 会读取 `render.yaml`。
3. 填写：
   - `AI_API_KEY`（可留空）
   - 如果使用 Neon，把 Blueprint 中的数据库替换为手动创建的 Web Service（见方式 B）
4. Apply，等待构建完成。

方式 B：手动创建（推荐配合 Neon）

1. New → **Web Service** → 选择仓库。
2. 配置：
   - Runtime：**Node**
   - Build Command：`npm install --omit=dev`
   - Start Command：`node server/index.js`
   - Health Check Path：`/api/health`
   - Instance Type：Free
3. 添加环境变量：

| Key | Value |
|-----|-------|
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `DATABASE_URL` | Neon 的连接串（带 `sslmode=require`） |
| `DB_DRIVER` | `postgres` |
| `DB_SSL` | `true` |
| `DB_SYNC` | `true` |
| `APP_PASSWORD` | 你的访问密码 |
| `JWT_SECRET` | 上一步生成的随机字符串 |
| `JWT_TTL` | `7d` |
| `AI_API_KEY` | 可选，DeepSeek/OpenAI Key |
| `AI_BASE_URL` | `https://api.deepseek.com/v1` |
| `AI_MODEL` | `deepseek-chat` |
| `NODE_VERSION` | `22` |

4. Create Web Service。
5. 构建完成后打开 `https://xxx.onrender.com`，输入 `APP_PASSWORD` 登录。

### 3. 验证

- `/api/health` 返回 `{"ok":true,"database":"postgres"}`。
- 登录后上传一份 TXT / Markdown，刷新页面数据仍在。
- 手机浏览器打开同一网址，登录后看到同一份资料。
- 重启 Render 服务，数据仍在（因为数据在 Neon，不在容器里）。

> Render 免费 Web Service 会在无访问时休眠，首次打开需要几十秒唤醒；数据库在 Neon 不受影响。

---

## 二、Railway（快速上线）

1. 注册 [Railway](https://railway.app/) → New Project。
2. **Deploy from GitHub repo**，选择项目。
3. 在项目里 **Add → Database → PostgreSQL**。
4. 打开 Web 服务 → Variables，添加：

| Key | Value |
|-----|-------|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}`（Railway 变量引用） |
| `DB_DRIVER` | `postgres` |
| `DB_SSL` | `false`（Railway 内网连接通常不需要 SSL） |
| `DB_SYNC` | `true` |
| `APP_PASSWORD` | 你的访问密码 |
| `JWT_SECRET` | 随机字符串 |
| `AI_API_KEY` | 可选 |
| `NODE_VERSION` | `22` |

5. Settings → Networking → **Generate Domain**。
6. 打开域名，用 `APP_PASSWORD` 登录。
7. Railway 会自动注入 `PORT`，应用会读取；`HOST` 默认 `0.0.0.0`。

> Railway 新账号有试用额度，之后按用量计费；具体以官网为准。

---

## 三、国内云服务器 / VPS（Docker Compose）

适合阿里云、腾讯云、华为云、轻量应用服务器。

### 1. 准备服务器

- Ubuntu 22.04 / 24.04，1 核 1G 起
- 安装 Docker 与 Compose：

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# 重新登录后
docker compose version
```

### 2. 上传项目并配置

```bash
git clone <你的仓库地址> study-notebook
cd study-notebook
cp .env.example .env
nano .env
```

至少修改：

```ini
NODE_ENV=production
APP_PASSWORD=你的强密码
JWT_SECRET=随机长字符串
POSTGRES_PASSWORD=数据库强密码
AI_API_KEY=可留空
```

> `.env` 同时被 Docker Compose 用于插值，所以 `POSTGRES_PASSWORD` 也写在这里。
> `DATABASE_URL` 在 Compose 里由 `db` 服务自动拼装，不需要手改。

### 3. 启动

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

浏览器打开 `http://服务器公网IP/`。

### 4. 域名 + HTTPS（Nginx + Certbot 或 Caddy）

**方式 A：Caddy（推荐，自动 HTTPS）**

项目已带 `Caddyfile` 和 `docker-compose.caddy.yml`：

```bash
nano Caddyfile
# 把 {$DOMAIN:localhost} 保持不动，然后：
DOMAIN=study.example.com docker compose -f docker-compose.caddy.yml up -d --build
```

Caddy 会自动申请 Let's Encrypt 证书。DNS 把 `study.example.com` A 记录指向服务器 IP 即可。

**方式 B：Nginx + 证书**

- 将域名解析到服务器
- 使用 Certbot 申请证书后，把证书挂载到 Nginx 并增加 443 server 块
- 或者在宿主机装 Caddy/Nginx 反代到 `127.0.0.1:80`

无论哪种，最终必须是 **HTTPS** 访问。

### 5. 防火墙

- 云厂商安全组放行 **80 / 443**
- 服务器本机：

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

不要对公网开放 5432（PostgreSQL）和 8787（应用内部端口）。

---

## 四、环境变量怎么配置

### 本地 `.env`

```ini
DATABASE_URL=postgresql://...
APP_PASSWORD=...
JWT_SECRET=...
```

### Render

Dashboard → 你的服务 → Environment → Add Environment Variable。
修改后会自动重新部署。

### Railway

Project → 服务 → Variables。支持 `${{Postgres.DATABASE_URL}}` 引用数据库变量。

### Docker Compose

根目录 `.env`：

```ini
POSTGRES_DB=study_notebook
POSTGRES_USER=study
POSTGRES_PASSWORD=...
APP_PASSWORD=...
JWT_SECRET=...
```

Compose 会读取并注入；应用容器的 `DATABASE_URL` 指向 `db:5432`，不需要暴露数据库端口。

> 不要把 `.env` 提交到 Git；`.gitignore` 已忽略。

---

## 五、数据库初始化与迁移

- 应用启动时 `DB_SYNC=true` 会自动建表（`sequelize.sync()`，不会删除已有数据）。
- 也可以手动：

```bash
npm run db:sync
```

或在云数据库 SQL 控制台执行 [../server/db/schema.sql](../server/db/schema.sql)。

### 修改表结构

当前没有迁移历史。推荐流程：

1. 先导出备份（设置 → 导出数据，或 `pg_dump`）。
2. 修改 `server/db/models.js` / `schema.sql`。
3. 在数据库执行 `ALTER TABLE`，或临时用迁移工具。
4. 部署后验证。

### 备份

```bash
pg_dump "$DATABASE_URL" > backup-$(date +%F).sql
```

恢复：

```bash
psql "$DATABASE_URL" < backup-2026-12-06.sql
```

---

## 六、前后端分离部署（可选）

默认前端由 Express 托管，最简单。如果要把前端放 CDN / 静态托管：

1. 把 `frontend/` 上传到 Vercel / Netlify / OSS。
2. 修改 `frontend/config.js`：

```js
window.SN_CONFIG = { apiBase: 'https://api.example.com', ... };
```

3. 在后端设置：

```ini
CORS_ORIGIN=https://你的前端域名
```

4. 重新部署后端。前端请求会带 `Authorization`，后端按白名单返回 CORS 头。

---

## 七、部署后验收清单

- [ ] `GET /api/health` 返回 `ok:true`、`database:postgres`
- [ ] 打开首页出现访问密码页
- [ ] 错误密码提示“访问密码不正确”
- [ ] 正确密码进入后，刷新页面仍保持登录
- [ ] 上传资料后刷新，数据仍在
- [ ] 手机 4G/5G 打开同一网址，登录后看到相同资料
- [ ] 重启应用容器/服务，数据仍在（数据库独立）
- [ ] 「设置 → 导出全部数据」能下载 JSON
- [ ] 退出登录后回到密码页

---

## 八、常见问题

### 502 Bad Gateway

- 容器内应用没起来：`docker compose logs app`
- `DATABASE_URL` 错误或数据库未就绪：`docker compose logs db`
- Render/Railway 端口：应用必须监听 `0.0.0.0` 和平台提供的 `PORT`

### 数据库连接失败 / SSL 错误

- 云数据库通常要 `DB_SSL=true`，并在连接串加 `?sslmode=require`
- 同机 Docker PostgreSQL 用 `DB_SSL=false`
- 检查数据库白名单是否允许云平台出口 IP

### 登录后立刻又回登录页

- `JWT_SECRET` 在多次部署间被改变（每次重新生成会导致旧 token 失效）
- 浏览器禁用了 localStorage
- 系统时间不正确

### 上传大资料返回 413

- 调整 `MAX_BODY_MB`（默认 40）和 Nginx `client_max_body_size`（默认 45m）

### CORS 错误

- 同源部署不需要配置 `CORS_ORIGIN`
- 分离部署时填前端完整来源，例如 `https://study.example.com`，不要带路径

### 免费平台休眠

- Render 免费 Web 服务会休眠，首次访问慢属正常
- 数据库在 Neon 不受 Web 休眠影响

---

## 九、安全清单

- [ ] 使用 HTTPS
- [ ] `APP_PASSWORD` 足够强且未泄露
- [ ] `JWT_SECRET` 随机且只存在服务器
- [ ] 不对公网开放 PostgreSQL 端口
- [ ] 不在前端保存 AI Key（优先服务器环境变量）
- [ ] 定期备份数据库
- [ ] 不把 `.env`、`pgdata`、备份文件提交到 Git
