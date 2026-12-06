// cloud-functions/express/[[default]].js
'use strict';

// 引入你项目原本的 app
const app = require('../../server/app');

// 导出请求处理函数
module.exports = async function handler(req, res) {
  return app(req, res);
};
