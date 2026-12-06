// cloud-functions/[[default]].js
'use strict';

// 因为现在在 cloud-functions 根目录，所以只需要跳出一层去找 server
const app = require('../server/app');

module.exports = async function handler(req, res) {
  return app(req, res);
};
