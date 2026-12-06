// cloud-functions/[[default]].js
import express from 'express';
// 关键改动：如果 server/app.js 是 CommonJS 导出，需要用 * as 语法
import * as appModule from '../server/app.js'; 

const app = express();

// 如果 server/app.js 导出的就是一个 Express 实例，直接使用
// 如果它导出的是一个配置函数，这里可能需要调用它
const serverApp = appModule.default || appModule;

// 将你的原始应用作为中间件挂载，或者直接整合其路由
app.use(serverApp);

export default app;
