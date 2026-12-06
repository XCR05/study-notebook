/* =========================================================================
 * server/app.js —— Express 应用装配
 * ====================================================================== */
'use strict';

const path = require('node:path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { ZodError } = require('zod');
const { HttpError } = require('./lib/http');
const { createRequireAuth } = require('./middleware/auth');
const { createAuthRouter } = require('./routes/auth');
const { createDataRouter } = require('./routes/data');
const { createResourceRouter } = require('./routes/resource');
const { createLearningRouter } = require('./routes/learning');
const { createAiRouter } = require('./routes/ai');
const { schemas } = require('./validation');

function createApp(config, repo, options) {
  const opts = options || {};
  const apiOnly = !!opts.apiOnly;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );

  if (config.corsOrigins.length) {
    app.use(
      cors({
        origin(origin, callback) {
          if (!origin) return callback(null, true);
          if (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
            return callback(null, true);
          }
          callback(new HttpError(403, '该来源不在 CORS_ORIGIN 白名单中'));
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        maxAge: 86400
      })
    );
  }

  app.use(express.json({ limit: config.maxBody }));
  app.use(express.urlencoded({ extended: false, limit: config.maxBody }));

  if (config.logRequests) {
    app.use((req, res, next) => {
      const started = Date.now();
      res.on('finish', () => {
        console.log(`[http] ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`);
      });
      next();
    });
  }

  const api = express.Router();
  const requireAuth = createRequireAuth(config);

  api.get('/health', (req, res) => {
    res.json({
      ok: true,
      app: 'study-notebook',
      version: config.version,
      database: repo.driver,
      ai: config.ai.enabled,
      auth: !config.auth.disabled,
      time: new Date().toISOString()
    });
  });

  api.use('/auth', createAuthRouter(config, requireAuth));

  // 以下所有 API 都需要登录
  api.use(requireAuth);

  api.use(createDataRouter(config, repo));
  api.use('/ai', createAiRouter(config));

  api.get('/learning-items', async (req, res, next) => {
    try {
      const rows = await repo.list('learning_items', { limit: req.query.limit });
      res.json({ items: rows, total: rows.length });
    } catch (e) {
      next(e);
    }
  });

  const genericResources = [
    { path: '/materials', table: 'materials', name: '资料', schema: schemas.materials },
    { path: '/notes', table: 'notes', name: '笔记', schema: schemas.notes },
    { path: '/mistakes', table: 'mistake_book', name: '错题', schema: schemas.mistakes },
    { path: '/confusions', table: 'confusion_pairs', name: '易混淆知识点', schema: schemas.confusions },
    { path: '/chat-messages', table: 'chat_messages', name: '问答记录', schema: schemas['chat-messages'] },
    { path: '/study-records', table: 'study_records', name: '学习记录', schema: schemas['study-records'] }
  ];
  for (const item of genericResources) {
    api.use(item.path, createResourceRouter({ repo, table: item.table, name: item.name, schemas: item.schema }));
  }

  const learningResources = [
    { path: '/mindmaps', kind: 'mindmap', name: '思维导图' },
    { path: '/quizzes', kind: 'quiz', name: '自测题' },
    { path: '/summaries', kind: 'summary', name: '章节总结' },
    { path: '/flashcards', kind: 'flashcards', name: '抽认卡' }
  ];
  for (const item of learningResources) {
    api.use(item.path, createLearningRouter({ repo, kind: item.kind, name: item.name }));
  }

  api.get('/', (req, res) => {
    res.json({ app: 'study-notebook', version: config.version, database: repo.driver });
  });

  api.use((req, res) => {
    res.status(404).json({ error: '接口不存在：' + req.method + ' ' + req.originalUrl });
  });

  if (apiOnly) {
    // EdgeOne 的 /api 函数路由会剥掉 /api 前缀；这里同时兼容带前缀和不带前缀的请求
    app.use((req, res, next) => {
      if (req.url === '/api') req.url = '/';
      else if (req.url.startsWith('/api/')) req.url = req.url.slice(4);
      next();
    });
    app.use(api);
  } else {
    app.use('/api', api);
  }

  if (!apiOnly) {
    // ------------------------------ 静态前端 ------------------------------
    app.use(
      express.static(config.publicDir, {
        index: false,
        etag: true,
        setHeaders(res, filePath) {
          const normalized = filePath.split(path.sep).join('/');
          if (normalized.includes('/vendor/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        }
      })
    );

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.publicDir, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  }

  // ------------------------------ 错误处理 ------------------------------
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || 500;
    let message = err.message || '服务器内部错误';
    let details = err.details;

    if (err instanceof ZodError) {
      status = 400;
      message = '参数校验失败';
      details = err.issues;
    } else if (err.type === 'entity.too.large') {
      status = 413;
      message = '请求体过大，请减小文件或分批导入';
    } else if (err.type === 'entity.parse.failed') {
      status = 400;
      message = '请求体不是有效 JSON';
    } else if (err.name && err.name.startsWith('Sequelize')) {
      status = status >= 500 ? 500 : status;
      if (!config.isProduction) message = err.message;
      else message = '数据库操作失败';
    }

    if (status >= 500 && status !== 503) console.error('[error]', err);
    const body = { error: message };
    if (details && !config.isProduction) body.details = details;
    res.status(status).json(body);
  });

  return app;
}

module.exports = { createApp };
