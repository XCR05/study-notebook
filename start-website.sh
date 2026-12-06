#!/usr/bin/env sh
# 启动学习笔记本（线上平台模式）
# 需要先配置 .env，并确保 PostgreSQL 可连接。
cd "$(dirname "$0")" || exit 1
exec node server/index.js "$@"
