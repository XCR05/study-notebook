/* =========================================================================
 * server/config.js —— 后端配置
 * 所有敏感信息都从环境变量 / .env 读取，不写死在代码里。
 * ====================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

// 正常 Node 部署：server/ 的上一级是项目根目录
// EdgeOne 构建：server/ 被复制到 cloud-functions/server/，项目根目录在上两级
function findProjectRoot() {
  const candidates = [path.join(__dirname, '..'), path.join(__dirname, '..', '..')];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'frontend'))) {
        return dir;
      }
    } catch (e) {
      /* ignore */
    }
  }
  return candidates[0];
}

const ROOT = findProjectRoot();
dotenv.config({ path: path.join(ROOT, '.env') });

const VERSION = process.env.APP_VERSION || '2.0.0';

function bool(value, fallback) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function loadConfig() {
  const env = process.env.NODE_ENV || 'development';
  const isProduction = env === 'production';
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  const driver = String(process.env.DB_DRIVER || (databaseUrl ? 'postgres' : 'memory')).toLowerCase();
  const appPassword = String(process.env.APP_PASSWORD || (isProduction ? '' : 'study123'));
  const jwtSecret = String(process.env.JWT_SECRET || (isProduction ? '' : 'dev-only-change-this-secret'));

  return {
    env,
    isProduction,
    root: ROOT,
    version: VERSION,
    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 8787),
    trustProxy: bool(process.env.TRUST_PROXY, isProduction),
    logRequests: bool(process.env.LOG_REQUESTS, !isProduction),
    maxBody: `${Number(process.env.MAX_BODY_MB || 40)}mb`,
    publicDir: path.join(ROOT, 'frontend'),

    database: {
      driver: driver === 'memory' ? 'memory' : 'postgres',
      url: databaseUrl,
      ssl:
        bool(process.env.DB_SSL, /sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl)) ||
        /sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl),
      sync: bool(process.env.DB_SYNC, true),
      poolMax: Number(process.env.DB_POOL_MAX || 8),
      logSql: bool(process.env.DB_LOG_SQL, false)
    },

    auth: {
      appPassword,
      jwtSecret,
      tokenTtl: process.env.JWT_TTL || '7d',
      disabled: bool(process.env.AUTH_DISABLED, false),
      cookieName: 'sn_token',
      loginWindowMs: Number(process.env.LOGIN_WINDOW_MINUTES || 15) * 60 * 1000,
      loginMaxAttempts: Number(process.env.LOGIN_MAX_ATTEMPTS || 10)
    },

    corsOrigins: splitList(process.env.CORS_ORIGIN),

    ai: {
      baseUrl: String(process.env.AI_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, ''),
      apiKey: String(process.env.AI_API_KEY || ''),
      model: String(process.env.AI_MODEL || 'deepseek-chat'),
      get enabled() {
        return !!this.apiKey;
      },
      timeoutMs: Number(process.env.AI_TIMEOUT_MS || 90000)
    }
  };
}

/** 启动前检查生产环境的关键配置 */
function validateConfig(config) {
  const errors = [];
  if (config.isProduction) {
    if (!config.database.url) errors.push('生产环境必须配置 DATABASE_URL（云 PostgreSQL 连接串）');
    if (config.database.driver === 'memory') errors.push('生产环境不能使用 DB_DRIVER=memory');
    if (!config.auth.appPassword || config.auth.appPassword.length < 6) {
      errors.push('生产环境必须配置 APP_PASSWORD（至少 6 位）');
    }
    if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 16) {
      errors.push('生产环境必须配置 JWT_SECRET（至少 16 位随机字符串）');
    }
  }
  if (errors.length) {
    const err = new Error('配置检查失败：\n  - ' + errors.join('\n  - '));
    err.code = 'CONFIG_INVALID';
    throw err;
  }
}

module.exports = { loadConfig, validateConfig, bool, splitList };
