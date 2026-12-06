/* =========================================================================
 * config.js —— 前端运行配置
 * -------------------------------------------------------------------------
 * apiBase：
 *   · 留空 = 与后端同源（由 Express 托管本前端，推荐）
 *   · 前后端分离部署时填后端地址，例如 https://api.example.com
 *     （会自动补上 /api；也可以直接填 https://api.example.com/api）
 * ====================================================================== */
window.SN_CONFIG = {
  appName: '学习笔记本',
  version: '2.0.0',
  subtitle: '把资料变成问答、抽认卡和自测题',
  themeColor: '#3b82f6',

  // 后端 API 根地址；留空表示同源
  apiBase: '',

  // AI：兼容 OpenAI Chat Completions 协议
  // 生产环境推荐在服务器 .env 配置 AI_API_KEY，前端勾选“使用服务器 AI”
  ai: {
    baseUrl: '',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.3,
    timeoutMs: 60000,
    useServer: false
  },

  // 本地检索参数（纯前端计算）
  retrieval: {
    chunkSize: 480,
    overlap: 60,
    topK: 6,
    minScore: 0.12
  },

  // 错题复习间隔（天）
  reviewIntervals: [1, 2, 4, 7, 15, 30]
};
