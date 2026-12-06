/* =========================================================================
 * server/routes/learning.js —— 思维导图 / 自测题 / 章节总结 / 抽认卡 REST 资源
 * 底层统一存 learning_items，按 kind 区分资源。
 * ====================================================================== */
'use strict';

const express = require('express');
const { asyncHandler, validateBody, validateIdParam, HttpError } = require('../lib/http');
const { schemas } = require('../validation');

function assertPayload(kind, payload) {
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'payload 必须是对象');
  if (kind === 'mindmap' && !payload.tree) throw new HttpError(400, '思维导图缺少 payload.tree');
  if (kind === 'quiz' && !Array.isArray(payload.questions)) {
    throw new HttpError(400, '自测题缺少 payload.questions 数组');
  }
  if (kind === 'summary' && !Array.isArray(payload.sections) && !Array.isArray(payload.points)) {
    throw new HttpError(400, '章节总结缺少 payload.sections 或 payload.points');
  }
  if (kind === 'flashcards' && !Array.isArray(payload.cards)) {
    throw new HttpError(400, '抽认卡缺少 payload.cards 数组');
  }
}

function createLearningRouter(options) {
  const { repo, kind, name } = options;
  const router = express.Router();
  const label = name || kind;

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await repo.list('learning_items', {
        where: { kind, subject: req.query.subject },
        limit: req.query.limit
      });
      res.json({ items: rows, total: rows.length });
    })
  );

  router.post(
    '/',
    validateBody(schemas.learning.create),
    asyncHandler(async (req, res) => {
      assertPayload(kind, req.body.payload);
      if (req.body.id && (await repo.get('learning_items', req.body.id))) {
        throw new HttpError(409, `${label} 已存在：${req.body.id}`);
      }
      const row = await repo.create('learning_items', Object.assign({}, req.body, { kind }));
      res.status(201).location(`${req.baseUrl}/${encodeURIComponent(row.id)}`).json(row);
    })
  );

  router.get(
    '/:id',
    validateIdParam,
    asyncHandler(async (req, res) => {
      const row = await repo.get('learning_items', req.params.id);
      if (!row || row.kind !== kind) throw new HttpError(404, `${label} 不存在`);
      res.json(row);
    })
  );

  const update = asyncHandler(async (req, res) => {
    const existing = await repo.get('learning_items', req.params.id);
    if (!existing || existing.kind !== kind) throw new HttpError(404, `${label} 不存在`);
    if (req.body.payload) assertPayload(kind, req.body.payload);
    const row = await repo.update('learning_items', req.params.id, req.body);
    res.json(row);
  });

  router.put('/:id', validateIdParam, validateBody(schemas.learning.update), update);
  router.patch('/:id', validateIdParam, validateBody(schemas.learning.update), update);

  router.delete(
    '/:id',
    validateIdParam,
    asyncHandler(async (req, res) => {
      const existing = await repo.get('learning_items', req.params.id);
      if (!existing || existing.kind !== kind) throw new HttpError(404, `${label} 不存在`);
      await repo.remove('learning_items', req.params.id);
      res.status(204).end();
    })
  );

  return router;
}

module.exports = { createLearningRouter };
