# 学习笔记本 · 线上平台版

一个**个人自用、可部署到公网**的学习平台：资料库、AI 问答、思维导图、抽认卡、多题型自测、错题本、易混淆知识点、学习统计。

这一版不再是「本地单机 Web 应用」：

```
浏览器（电脑 / 平板 / 手机）
        │  HTTPS
        ▼
Nginx / Caddy / 云平台负载均衡
        │
        ▼
Express 服务（静态前端 + REST API + JWT 登录 + AI 代理）
        │
        ▼
Sequelize ORM
        │
        ▼
PostgreSQL 云数据库（Neon / Supabase / Railway / RDS / 自建）
```

- 前端与后端目录分离：`frontend/` 与 `server/`
- 前端是原生 HTML/CSS/JS，无需构建；Express 直接托管 `frontend/`，也可以把整个目录上传到 CDN / 静态托管
- 数据全部通过 REST API 写入 PostgreSQL，不再使用本地 JSON / SQLite / IndexedDB
- 访问密码 + JWT，防止公网暴露后被陌生人改数据
- 启动监听 `0.0.0.0`，不自动打开浏览器，适合 Docker / Render / Railway / VPS
- 附带 Dockerfile、docker-compose（PostgreSQL + Nginx）、Render Blueprint 和部署指南

> 本地体验：`http://127.0.0.1:8787`
> 公网地址：部署后由云平台分配（见 [docs/DEPLOY.md](docs/DEPLOY.md)）

---

## 一、三步改造对应关系

### 第一步：前后端分离 + 云数据库

| 要求 | 实现 |
|------|------|
| 前端 / 后端分离 | `frontend/` 纯静态页面与脚本；`server/` Express 应用、路由、ORM、鉴权 |
| RESTful API | 资料、笔记、错题、易混淆、问答、学习记录均为标准 CRUD；导图 / 试卷 / 总结 / 抽认卡各有独立资源路由 |
| 废弃本地 JSON / SQLite | 删除旧 `server.js` 的 JSON 文件存储；业务数据只进 PostgreSQL |
| 引入 ORM | **Sequelize 6** + `pg`，模型定义在 `server/db/models.js`，启动自动建表 |
| 云数据库配置 | `.env` 的 `DATABASE_URL` + `DB_SSL`；支持 Neon / Supabase / Railway / 阿里云 RDS / 腾讯云 |
| 环境变量文件 | `.env.example` 模板；`.env` 本地文件（已 gitignore） |

### 第二步：前端对接 + 平台化

| 要求 | 实现 |
|------|------|
| 数据请求走 API | `frontend/api.js` 统一封装 fetch；`store.js` 只做内存缓存与乐观更新 |
| 用户验证 | `APP_PASSWORD` 登录，签发 7 天 JWT；所有 `/api/*`（除 health/login）都需要 Bearer Token |
| 防爆破 | 登录接口按 IP 限制尝试次数（默认 15 分钟 10 次） |
| 后端托管前端 | `express.static('frontend')` + SPA fallback；一个服务同时提供页面与 API |
| 前后端分离部署 | `CORS_ORIGIN` 白名单 + `frontend/config.js` 的 `apiBase` 可指向独立 API 域名 |

### 第三步：部署套件

| 要求 | 实现 |
|------|------|
| Dockerfile | 多阶段（安装生产依赖 → 非 root 运行），见 [Dockerfile](Dockerfile) |
| docker-compose | PostgreSQL + Express + Nginx 反向代理，见 [docker-compose.yml](docker-compose.yml) |
| 云端部署指南 | [docs/DEPLOY.md](docs/DEPLOY.md)，推荐 Render + Neon、Railway、国内云服务器 |
| 启动命令 | `npm start` → `node server/index.js`，监听 `0.0.0.0:8787`，无 `--open` |
| 健康检查 | `GET /api/health`，Docker / Render 已配置 |

---

## 二、本地启动

### 方式 A：本地真实 PostgreSQL（推荐，数据可持久化）

要求 Node.js 20+。

```bash
npm install

# 终端 1：启动嵌入式 PostgreSQL（首次会初始化 .pgdata/）
npm run db:start

# 终端 2：
npm start
```

`npm start` 实际执行：

```bash
node server/index.js --host 0.0.0.0 --no-open
```

`--no-open` 是兼容参数；服务不会自动打开浏览器。

`.env` 已指向：

```
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/study_notebook
```

打开 `http://127.0.0.1:8787`，输入 `.env` 里的 `APP_PASSWORD` 登录。

> `embedded-postgres` 只用于本地开发；生产请使用云 PostgreSQL。

### 方式 B：使用已有的 PostgreSQL / Neon / Supabase

```bash
cp .env.example .env
# 编辑 .env：DATABASE_URL、APP_PASSWORD、JWT_SECRET
npm install
npm start
```

数据库表会在启动时自动创建（`DB_SYNC=true`）；也可以手动执行 [server/db/schema.sql](server/db/schema.sql) 或 `npm run db:sync`。

### 方式 C：没有数据库，仅演示界面（不持久化）

```bash
DB_DRIVER=memory npm start
```

内存模式**仅限开发**：进程重启数据即清空；`NODE_ENV=production` 时会被配置检查拒绝。

---

## 三、环境变量

完整模板见 [.env.example](.env.example)。

| 变量 | 必填 | 说明 |
|------|------|------|
| `NODE_ENV` | 生产必填 | `production` 会强制检查数据库、密码、JWT 密钥 |
| `HOST` | 否 | 默认 `0.0.0.0` |
| `PORT` | 否 | 默认 `8787` |
| `DATABASE_URL` | 生产必填 | PostgreSQL 连接串，含 `sslmode=require`（云数据库通常需要） |
| `DB_DRIVER` | 否 | `postgres`（默认）/ `memory`（仅开发） |
| `DB_SSL` | 否 | 云数据库一般 `true`；同机 Docker 的 PostgreSQL 为 `false` |
| `DB_SYNC` | 否 | 启动时自动 `sequelize.sync()`，默认 `true` |
| `APP_PASSWORD` | 生产必填 | 登录访问密码，至少 6 位 |
| `JWT_SECRET` | 生产必填 | JWT 签名密钥，至少 16 位随机字符串 |
| `JWT_TTL` | 否 | 登录有效期，默认 `7d` |
| `CORS_ORIGIN` | 分离部署时 | 前端来源白名单，多个用逗号分隔；同源部署留空 |
| `AI_API_KEY` | 可选 | 服务器端 AI Key，供 `/api/ai/chat` 代理使用 |
| `AI_BASE_URL` | 可选 | 默认 `https://api.deepseek.com/v1` |
| `AI_MODEL` | 可选 | 默认 `deepseek-chat` |
| `MAX_BODY_MB` | 否 | 请求体上限，默认 40MB |
| `TRUST_PROXY` | 否 | 在 Nginx / 云平台后设为 `true` |

生成密钥：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 四、登录与权限

- 打开站点先进入访问密码页。
- 密码正确后服务端签发 JWT，浏览器保存在 `localStorage('sn.auth.token')`。
- 所有数据 API 都要求 `Authorization: Bearer <token>`。
- 401 会自动清除 token 并回到登录页；JWT 过期时间默认 7 天。
- 登录失败次数过多会临时锁定（默认 10 次 / 15 分钟）。
- 退出登录在「设置 → 账号与云端数据库 → 退出登录」。

这是**单人平台**，没有注册、多用户、角色权限；适合个人自用。

---

## 五、REST API

统一前缀：`/api`。除 `GET /api/health`、`POST /api/auth/login` 外都需要登录。

### 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | `{password}` → `{token, expiresIn, user}` |
| GET | `/api/auth/me` | 当前登录用户 |
| POST | `/api/auth/logout` | 退出（JWT 无状态，客户端删除 token） |

### 启动数据 / 备份

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/bootstrap` | 一次性返回 7 张表 + meta，前端启动用 |
| GET | `/api/export` | 导出全部数据 JSON |
| POST | `/api/import` | 覆盖导入 `{tables:{...}}` |
| DELETE | `/api/data` | 清空云端数据 |

### 通用资源（GET 列表 / POST 创建 / GET :id / PUT/PATCH :id / DELETE :id）

| 路径 | 表 |
|------|----|
| `/api/materials` | 资料 |
| `/api/notes` | 笔记 |
| `/api/mistakes` | 错题本 |
| `/api/confusions` | 易混淆知识点 |
| `/api/chat-messages` | 问答记录 |
| `/api/study-records` | 学习记录 |

### 学习内容资源

| 路径 | kind | payload 要求 |
|------|------|--------------|
| `/api/mindmaps` | `mindmap` | `payload.tree` |
| `/api/quizzes` | `quiz` | `payload.questions` 数组 |
| `/api/summaries` | `summary` | `payload.sections` 或 `payload.points` |
| `/api/flashcards` | `flashcards` | `payload.cards` 数组 |

示例：

```bash
TOKEN=$(curl -s -X POST http://localhost:8787/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"password":"你的密码"}' | node -pe 'JSON.parse(fs.readFileSync(0)).token')

curl -s http://localhost:8787/api/mindmaps \
  -H "Authorization: Bearer $TOKEN"

curl -s -X POST http://localhost:8787/api/mindmaps \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"id":"mm_demo","title":"细胞呼吸","payload":{"tree":{"title":"细胞呼吸","children":[]}}}'
```

响应：创建返回 `201` + `Location`；列表返回 `{items,total}`；删除返回 `204`。

### AI

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/ai/status` | 服务器是否配置 AI |
| POST | `/api/ai/chat` | OpenAI 兼容代理，Key 不出服务器 |

---

## 六、数据库

- ORM：Sequelize 6，模型：[server/db/models.js](server/db/models.js)
- 表结构 SQL：[server/db/schema.sql](server/db/schema.sql)
- 自动建表：`DB_SYNC=true` 时启动执行 `sequelize.sync()`
- 手动建表：`npm run db:sync` 或云数据库 SQL 控制台执行 schema.sql

7 张表：`materials`、`notes`、`learning_items`、`study_records`、`chat_messages`、`mistake_book`、`confusion_pairs`。

备份：

```bash
pg_dump "$DATABASE_URL" > backup.sql
# 恢复
psql "$DATABASE_URL" < backup.sql
```

也可以登录后在「设置 → 数据管理」导出 JSON。

---

## 七、Docker 部署

```bash
cp .env.example .env
# 至少修改：APP_PASSWORD、JWT_SECRET、POSTGRES_PASSWORD
docker compose up -d --build
```

访问 `http://服务器IP/`（Nginx 反向代理到应用）。

服务组成：

- `db`：PostgreSQL 16，数据存于 `pgdata` volume
- `app`：Express 应用（非 root 运行，不直接暴露端口）
- `nginx`：80 端口入口，`client_max_body_size 45m`

HTTPS / 域名 / 免费云平台步骤见 **[docs/DEPLOY.md](docs/DEPLOY.md)**。

---

## 八、测试

```bash
npm test
```

- `tests/core.test.cjs`：29 项纯逻辑（检索、出题、判分、间隔重复、统计、导出）
- `tests/server.test.cjs`：21 项后端 API（JWT、401、CORS、CRUD、资源隔离、导入导出、清空）
- `tests/ui.test.cjs`：25 项 jsdom + 真实 Express API 端到端测试

浏览器人工验收：

```bash
node preview/login-smoke.cjs   # 需要本机已启动 Edge 和站点
```

---

## 九、从旧版本迁移

旧版本把数据存在浏览器 IndexedDB / 本地 `data/db.json`。迁移方式：

1. 打开旧站点，「设置 → 导出全部数据」得到 JSON。
2. 启动新平台，登录。
3. 「设置 → 数据管理 → 导入备份」上传 JSON。
4. 导入会覆盖云端数据库；导入后刷新页面即可。

---

## 十、目录结构

```
study-notebook/
├── frontend/                 纯静态前端（由 Express 托管）
│   ├── index.html
│   ├── styles.css
│   ├── config.js             apiBase / AI 默认配置
│   ├── api.js                fetch 封装 + JWT
│   ├── store.js              API 数据层 + 乐观更新
│   ├── auth.js               登录门禁
│   ├── core.js               纯逻辑（检索/出题/判分/统计）
│   ├── app.js / tools.js / quiz-enhanced.js / study.js / ui.js / ai.js
│   └── vendor/pdfjs/         本地 PDF.js
├── server/
│   ├── index.js              启动入口（0.0.0.0，无自动打开浏览器）
│   ├── app.js                Express 装配
│   ├── config.js             .env 读取与生产校验
│   ├── db/                   Sequelize 模型、仓库、schema.sql
│   ├── routes/               auth / resources / learning / data / ai
│   ├── middleware/auth.js    JWT、限流
│   └── validation.js         Zod 请求校验
├── tests/
├── scripts/dev-db.mjs        本地嵌入式 PostgreSQL
├── docs/DEPLOY.md            云端部署指南
├── Dockerfile
├── docker-compose.yml        PostgreSQL + Express + Nginx
├── docker-compose.caddy.yml  PostgreSQL + Express + Caddy（自动 HTTPS）
├── nginx.conf / Caddyfile
├── render.yaml
└── .env.example
```

---

## 十一、安全与限制

- 公网部署必须使用 **HTTPS**（Nginx/Caddy/云平台自动证书），否则密码和 JWT 可能被窃听。
- `APP_PASSWORD` 不要使用示例值；`JWT_SECRET` 必须随机且保密。
- 这是单用户平台，没有注册与多租户隔离；不要公开分享访问密码。
- 免费云数据库可能有容量/休眠/到期限制，重要数据请定期 `pg_dump`。
- AI Key 建议只放服务器环境变量；浏览器端填写只适合临时使用。
- 扫描版 PDF 仍无法提取文字，需要手动粘贴正文。
- 没有自动数据库迁移历史；字段变更请新增 migration 或导出备份后重建。
