/* =========================================================================
 * server/routes/auth.js —— 登录 / 会话
 * ====================================================================== */
'use strict';

const express = require('express');
const { asyncHandler, validateBody, HttpError } = require('../lib/http');
const { safeEqual, signToken, createLoginLimiter } = require('../middleware/auth');
const { schemas } = require('../validation');

function createAuthRouter(config, requireAuth) {
  const router = express.Router();
  const loginLimiter = createLoginLimiter(config);

  router.post(
    '/login',
    loginLimiter,
    validateBody(schemas.login),
    asyncHandler(async (req, res) => {
      if (!config.auth.appPassword) {
        throw new HttpError(503, '服务端未设置访问密码，请联系管理员');
      }
      if (!safeEqual(req.body.password, config.auth.appPassword)) {
        throw new HttpError(401, '访问密码不正确');
      }
      loginLimiter.reset(req.ip);
      const token = signToken(config);
      res.json({
        token,
        tokenType: 'Bearer',
        expiresIn: config.auth.tokenTtl,
        user: { id: 'owner', name: '学习笔记本' }
      });
    })
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ user: req.user || { id: 'owner', name: '学习笔记本' }, authenticated: true });
    })
  );

  router.post('/logout', requireAuth, (req, res) => {
    // JWT 无状态；客户端删除 token 即可。保留接口方便前端调用与未来扩展。
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };
