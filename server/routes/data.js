/* =========================================================================
 * server/routes/data.js —— 启动数据、导入导出、清空
 * ====================================================================== */
'use strict';

const express = require('express');
const { asyncHandler, HttpError } = require('../lib/http');
const { TABLES } = require('../db/tables');

function createDataRouter(config, repo) {
  const router = express.Router();

  const meta = () => ({
    app: 'study-notebook',
    version: config.version,
    database: repo.driver,
    ai: config.ai.enabled,
    aiModel: config.ai.enabled ? config.ai.model : null,
    auth: !config.auth.disabled,
    serverTime: new Date().toISOString()
  });

  router.get(
    '/bootstrap',
    asyncHandler(async (req, res) => {
      const tables = await repo.bootstrap();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ tables, meta: meta() });
    })
  );

  router.get(
    '/export',
    asyncHandler(async (req, res) => {
      const tables = await repo.bootstrap();
      res.setHeader('Content-Disposition', 'attachment; filename="study-notebook-backup.json"');
      res.json({ app: 'study-notebook', version: config.version, exportedAt: new Date().toISOString(), tables });
    })
  );

  router.post(
    '/import',
    asyncHandler(async (req, res) => {
      const payload = req.body || {};
      const tables = payload.tables || payload;
      if (!tables || typeof tables !== 'object' || Array.isArray(tables)) {
        throw new HttpError(400, '备份文件格式不正确');
      }
      const cleaned = {};
      let total = 0;
      for (const table of TABLES) {
        const rows = tables[table];
        if (rows != null && !Array.isArray(rows)) throw new HttpError(400, `${table} 必须是数组`);
        cleaned[table] = Array.isArray(rows) ? rows : [];
        total += cleaned[table].length;
        if (cleaned[table].length > 100000) throw new HttpError(413, `${table} 行数过多`);
      }
      if (total > 300000) throw new HttpError(413, '导入数据量过大');
      const counts = await repo.replaceAll(cleaned);
      res.json({ ok: true, counts, importedAt: new Date().toISOString() });
    })
  );

  router.delete(
    '/data',
    asyncHandler(async (req, res) => {
      await repo.clearAll();
      res.json({ ok: true, clearedAt: new Date().toISOString() });
    })
  );

  router.get(
    '/meta',
    asyncHandler(async (req, res) => {
      res.json(meta());
    })
  );

  return router;
}

module.exports = { createDataRouter };
