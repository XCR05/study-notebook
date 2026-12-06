// cloud-functions/[[default]].js
'use strict';

const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
// 引入数据库仓库，如果你的路径不同，请微调
const { createRepository } = require('../server/db'); 

// 缓存 app 实例，避免每次请求都重新连接数据库
let appInstance = null;

module.exports = async function handler(req, res) {
  if (!appInstance) {
    try {
      const config = loadConfig();
      const repo = await createRepository(config);
      appInstance = createApp(config, repo); // 正确调用工厂函数
    } catch (err) {
      console.error('初始化失败:', err);
      return res.status(500).json({ error: 'Server Init Failed', details: err.message });
    }
  }
  
  // 交给 Express 处理
  return appInstance(req, res);
};
