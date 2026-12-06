// cloud-functions/[[default]].js
'use strict';
const { createApp } = require('../../server/app');
const { loadConfig } = require('../../server/config');
const { createRepository } = require('../../server/db');

// 懒加载实例，避免每次请求重复初始化
let appInstance = null;

module.exports = async function handler(req, res) {
  if (!appInstance) {
    const config = loadConfig();
    const repo = await createRepository(config);
    appInstance = createApp(config, repo);
  }
  return appInstance(req, res);
};
