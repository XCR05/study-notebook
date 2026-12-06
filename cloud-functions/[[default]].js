// cloud-functions/[[default]].js
'use strict';
const path = require('path');

// 动态加载根目录的依赖
const rootModules = path.join(__dirname, '../../node_modules');
module.paths.unshift(rootModules);

// 尝试引入你的应用工厂函数
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');

// ！！注意：如果你的 server/db 没有 index.js 导出 createRepository，请把这行删掉，并在下面使用内存模式或你自己导出的对象
const { createRepository } = require('../server/db');

let appInstance = null;

module.exports = async function handler(req, res) {
  if (!appInstance) {
    try {
      const config = loadConfig();
      // 如果你在 server/index.js 里是用别的方式连数据库的，请改成对应的方式
      const repo = await createRepository(config); 
      appInstance = createApp(config, repo);
    } catch (err) {
      console.error('Init Failed:', err);
      return res.status(500).json({ error: 'Server Init Failed', details: err.message });
    }
  }
  return appInstance(req, res);
};
