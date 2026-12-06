#!/usr/bin/env node
/* =========================================================================
 * server/index.js —— 线上服务入口
 *   启动：node server/index.js
 *   监听：HOST（默认 0.0.0.0）: PORT（默认 8787）
 *   不会自动打开浏览器，适合 Docker / Render / Railway / VPS。
 * ====================================================================== */
'use strict';

const { loadConfig, validateConfig } = require('./config');
const { createRepository } = require('./db');
const { createApp } = require('./app');

/** 支持 node server/index.js --host 0.0.0.0 --port 8787 --no-open */
function argValue(name) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

async function main() {
  const config = loadConfig();
  const cliHost = argValue('host');
  const cliPort = argValue('port');
  if (cliHost) config.host = cliHost;
  if (cliPort) config.port = Number(cliPort);
  // --no-open 是兼容参数：线上服务从不自动打开浏览器，这里直接忽略
  validateConfig(config);

  console.log('');
  console.log('  📘 学习笔记本 · 线上平台模式');
  console.log(`  环境：${config.env}`);
  console.log(`  数据库：${config.database.driver === 'memory' ? '内存（仅开发）' : 'PostgreSQL'}`);
  console.log(`  AI 代理：${config.ai.enabled ? '已启用 · ' + config.ai.model : '未配置（本地出题仍可用）'}`);
  console.log(`  登录保护：${config.auth.disabled ? '已关闭（AUTH_DISABLED）' : '已启用'}`);

  if (!config.isProduction) {
    if (config.auth.appPassword === 'study123') {
      console.warn('  [warn] 正在使用开发默认密码 study123，公网部署前务必修改 APP_PASSWORD');
    }
    if (config.auth.jwtSecret.startsWith('dev-only')) {
      console.warn('  [warn] 正在使用开发默认 JWT_SECRET，公网部署前务必修改');
    }
  }

  const repo = await createRepository(config);
  const app = createApp(config, repo);

  const server = app.listen(config.port, config.host, () => {
    const shownHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
    console.log(`  本机访问：http://${shownHost}:${config.port}`);
    console.log(`  监听地址：${config.host}:${config.port}`);
    console.log('  静态前端：frontend/');
    console.log('');
  });

  server.on('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[server] 端口 ${config.port} 已被占用`);
    } else {
      console.error('[server] 启动失败', err);
    }
    await repo.close().catch(() => {});
    process.exit(1);
  });

  const shutdown = async (signal) => {
    console.log(`\n[server] 收到 ${signal}，正在关闭…`);
    server.close(async () => {
      await repo.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
  process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));
}

main().catch((err) => {
  console.error('\n[server] 启动失败：' + err.message + '\n');
  if (err.code === 'CONFIG_INVALID') {
    console.error('请检查 .env 或部署平台的环境变量配置。\n');
  }
  process.exit(1);
});
