/* =========================================================================
 * server/routes/resource.js —— 标准 RESTful 资源路由工厂
 * GET / POST / GET :id / PUT / PATCH / DELETE
 * ====================================================================== */
'use strict';

const express = require('express');
const { asyncHandler, validateBody, validateIdParam, HttpError } = require('../lib/http');

function createResourceRouter(options) {
  const { repo, table, name, schemas } = options;
  const router = express.Router();
  const label = name || table;

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await repo.list(table, {
        where: {
          kind: req.query.kind,
          subject: req.query.subject,
          type: req.query.type
        },
        limit: req.query.limit
      });
      res.json({ items: rows, total: rows.length });
    })
  );

  router.post(
    '/',
    validateBody(schemas.create),
    asyncHandler(async (req, res) => {
      if (req.body.id && (await repo.get(table, req.body.id))) {
        throw new HttpError(409, `${label} 已存在：${req.body.id}`);
      }
      const row = await repo.create(table, req.body);
      res.status(201).location(`${req.baseUrl}/${encodeURIComponent(row.id)}`).json(row);
    })
  );

  router.get(
    '/:id',
    validateIdParam,
    asyncHandler(async (req, res) => {
      const row = await repo.get(table, req.params.id);
      if (!row) throw new HttpError(404, `${label} 不存在`);
      res.json(row);
    })
  );

  const update = asyncHandler(async (req, res) => {
    const existing = await repo.get(table, req.params.id);
    if (!existing) throw new HttpError(404, `${label} 不存在`);
    const row = await repo.update(table, req.params.id, req.body);
    res.json(row);
  });

  router.put('/:id', validateIdParam, validateBody(schemas.update), update);
  router.patch('/:id', validateIdParam, validateBody(schemas.update), update);

  router.delete(
    '/:id',
    validateIdParam,
    asyncHandler(async (req, res) => {
      const removed = await repo.remove(table, req.params.id);
      if (!removed) throw new HttpError(404, `${label} 不存在`);
      res.status(204).end();
    })
  );

  return router;
}

module.exports = { createResourceRouter };
