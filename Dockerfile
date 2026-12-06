# =============================================================================
# 学习笔记本 · 生产镜像
# 前端静态文件由 Express 直接托管；数据库为外部 PostgreSQL。
# =============================================================================
FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server ./server
COPY frontend ./frontend

# 以非 root 用户运行
USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/index.js"]
