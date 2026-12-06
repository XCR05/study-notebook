/* =========================================================================
 * server/routes/ai.js —— AI 代理（密钥只保存在服务器环境变量）
 * ====================================================================== */
'use strict';

const express = require('express');
const { asyncHandler, validateBody, HttpError } = require('../lib/http');
const { schemas } = require('../validation');

function createAiRouter(config) {
  const router = express.Router();

  router.get('/status', (req, res) => {
    res.json({ configured: config.ai.enabled, model: config.ai.model });
  });

  router.post(
    '/chat',
    validateBody(schemas.aiChat),
    asyncHandler(async (req, res) => {
      if (!config.ai.enabled) {
        throw new HttpError(503, '服务器未配置 AI_API_KEY，请使用本地出题或在设置中填写自己的 AI Key');
      }
      const url = /\/chat\/completions$/.test(config.ai.baseUrl)
        ? config.ai.baseUrl
        : config.ai.baseUrl + '/chat/completions';
      const payload = {
        model: req.body.model || config.ai.model,
        messages: req.body.messages,
        temperature: req.body.temperature == null ? 0.3 : req.body.temperature,
        stream: false
      };
      if (req.body.json) payload.response_format = { type: 'json_object' };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + config.ai.apiKey
          },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        const text = await response.text();
        if (!response.ok) {
          throw new HttpError(502, `AI 接口返回 ${response.status}：${text.slice(0, 300)}`);
        }
        let data;
        try {
          data = JSON.parse(text);
        } catch (e) {
          throw new HttpError(502, 'AI 接口返回的不是 JSON');
        }
        const content =
          data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (typeof content !== 'string') throw new HttpError(502, 'AI 返回内容为空');
        res.json({ content, model: data.model || payload.model, usage: data.usage || null });
      } catch (e) {
        if (e.name === 'AbortError') throw new HttpError(504, 'AI 请求超时');
        throw e;
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return router;
}

module.exports = { createAiRouter };
