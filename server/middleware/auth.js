/* =========================================================================
 * server/middleware/auth.js —— JWT 认证
 * ====================================================================== */
'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { HttpError } = require('../lib/http');

const ISSUER = 'study-notebook';

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function signToken(config) {
  return jwt.sign({ sub: 'owner' }, config.auth.jwtSecret, {
    expiresIn: config.auth.tokenTtl,
    issuer: ISSUER,
    audience: 'study-notebook-web'
  });
}

function verifyToken(token, config) {
  return jwt.verify(token, config.auth.jwtSecret, {
    issuer: ISSUER,
    audience: 'study-notebook-web'
  });
}

function createRequireAuth(config) {
  return function requireAuth(req, res, next) {
    if (config.auth.disabled) {
      req.user = { id: 'owner', name: '开发者模式' };
      return next();
    }
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return next(new HttpError(401, '未登录或登录已过期'));
    try {
      const payload = verifyToken(token, config);
      req.user = { id: payload.sub || 'owner', name: 'owner' };
      next();
    } catch (e) {
      next(new HttpError(401, '登录已过期，请重新登录'));
    }
  };
}

/**
 * 简单的登录限流：同一 IP 在窗口期内最多尝试 N 次。
 * 单实例内存实现，足够个人平台使用；多实例可用 Redis 替换。
 */
function createLoginLimiter(config) {
  const attempts = new Map();
  function loginLimiter(req, res, next) {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const entry = attempts.get(ip);
    if (!entry || entry.resetAt <= now) {
      attempts.set(ip, { count: 1, resetAt: now + config.auth.loginWindowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > config.auth.loginMaxAttempts) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return next(new HttpError(429, `尝试次数过多，请 ${retryAfter} 秒后再试`));
    }
    next();
  }
  loginLimiter.reset = (ip) => attempts.delete(String(ip));
  return loginLimiter;
}

module.exports = { safeEqual, signToken, verifyToken, createRequireAuth, createLoginLimiter, ISSUER };
