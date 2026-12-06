import express from 'express';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { loadConfig } = require('../server/config.js');
const { createApp } = require('../server/app.js');
const { createRepository } = require('../server/db/index.js');

let appPromise = null;

function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const config = loadConfig();
      const repo = await createRepository(config);
      return createApp(config, repo, { apiOnly: true });
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

const app = express();

// 把 EdgeOne 的 context.env 同步到 process.env
app.use((req, res, next) => {
  const env = req.context && req.context.env;
  if (env && typeof env === 'object') {
    for (const key of Object.keys(env)) {
      if (env[key] != null) process.env[key] = String(env[key]);
    }
  }
  next();
});

// 懒加载 Express API
app.use((req, res, next) => {
  getApp()
    .then((subApp) => subApp(req, res, next))
    .catch((err) => {
      console.error('[edgeone] API 初始化失败：', err);
      if (!res.headersSent) {
        res.status(500).json({
          error: '服务初始化失败，请检查 EdgeOne 环境变量（DATABASE_URL / APP_PASSWORD / JWT_SECRET）'
        });
      }
    });
});

export default app;
