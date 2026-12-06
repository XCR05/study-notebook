#!/usr/bin/env node
/* 初始化 / 迁移数据库表：node server/scripts/sync.js */
'use strict';

const { loadConfig, validateConfig } = require('../config');
const { createRepository } = require('../db');

(async () => {
  const config = loadConfig();
  validateConfig(config);
  const repo = await createRepository(config);
  const counts = await repo.counts();
  console.log('[db] 表结构已就绪，当前行数：', counts);
  await repo.close();
})().catch((e) => {
  console.error('[db] 初始化失败：', e.message);
  process.exit(1);
});
