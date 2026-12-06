/* =========================================================================
 * 后端 REST API 测试（MemoryRepo，不依赖真实 PostgreSQL）
 * 运行：node tests/server.test.cjs
 * ====================================================================== */
'use strict';

const assert = require('node:assert');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../server/app');
const { MemoryRepo } = require('../server/db/memoryRepo');

const PASSWORD = 'test-password';
const config = {
  env: 'test',
  isProduction: false,
  version: '2.0.0',
  host: '127.0.0.1',
  port: 0,
  trustProxy: false,
  logRequests: false,
  maxBody: '10mb',
  publicDir: path.join(__dirname, '..', 'frontend'),
  database: { driver: 'memory', url: '', ssl: false, sync: false, poolMax: 2, logSql: false },
  auth: {
    appPassword: PASSWORD,
    jwtSecret: 'test-secret-0123456789abcdef',
    tokenTtl: '1h',
    disabled: false,
    cookieName: 'sn_token',
    loginWindowMs: 60000,
    loginMaxAttempts: 1000
  },
  corsOrigins: [],
  ai: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    enabled: false,
    timeoutMs: 1000
  }
};

const repo = new MemoryRepo();
const app = createApp(config, repo);
const agent = request(app);
let token = '';
const auth = () => ({ Authorization: 'Bearer ' + token });

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(e && e.stack ? e.stack : e);
  }
}

async function run() {
  console.log('\n[1] 健康检查与登录');
  await test('健康检查公开可访问', async () => {
    const res = await agent.get('/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.ok, true);
    assert.strictEqual(res.body.database, 'memory');
    assert.strictEqual(res.body.auth, true);
  });

  await test('未登录访问 API 返回 401', async () => {
    const res = await agent.get('/api/bootstrap');
    assert.strictEqual(res.status, 401);
  });

  await test('错误密码返回 401', async () => {
    const res = await agent.post('/api/auth/login').send({ password: 'wrong-password' });
    assert.strictEqual(res.status, 401);
  });

  await test('正确密码签发 JWT', async () => {
    const res = await agent.post('/api/auth/login').send({ password: PASSWORD });
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.token);
    assert.strictEqual(res.body.user.id, 'owner');
    token = res.body.token;
    const me = await agent.get('/api/auth/me').set(auth());
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.body.authenticated, true);
  });

  await test('无效 token 返回 401', async () => {
    const res = await agent.get('/api/bootstrap').set({ Authorization: 'Bearer invalid.token.here' });
    assert.strictEqual(res.status, 401);
  });

  await test('CORS 白名单生效，未知来源被拒绝', async () => {
    const corsConfig = Object.assign({}, config, { corsOrigins: ['https://frontend.example.com'] });
    const corsApp = createApp(corsConfig, new MemoryRepo());
    const allowed = await request(corsApp)
      .options('/api/bootstrap')
      .set('Origin', 'https://frontend.example.com')
      .set('Access-Control-Request-Method', 'GET');
    assert.ok(allowed.status === 204 || allowed.status === 200);
    assert.strictEqual(allowed.headers['access-control-allow-origin'], 'https://frontend.example.com');

    const blocked = await request(corsApp).get('/api/health').set('Origin', 'https://evil.example.com');
    assert.strictEqual(blocked.status, 403);
  });

  console.log('\n[2] 静态前端');
  await test('首页与前端资源可访问', async () => {
    const home = await agent.get('/');
    assert.strictEqual(home.status, 200);
    assert.ok(home.text.includes('学习笔记本'));
    for (const file of ['/app.js', '/api.js', '/store.js', '/styles.css', '/vendor/pdfjs/pdf.min.mjs']) {
      const res = await agent.get(file);
      assert.strictEqual(res.status, 200, file + ' 访问失败');
    }
  });

  console.log('\n[3] 通用资源 CRUD');
  await test('资料：创建 / 读取 / 更新 / 删除', async () => {
    const create = await agent
      .post('/api/materials')
      .set(auth())
      .send({
        id: 'mat_1',
        title: '生物笔记',
        subject: '生物',
        content: '细胞呼吸是指有机物氧化分解并释放能量的过程。',
        word_count: 24
      });
    assert.strictEqual(create.status, 201);
    assert.strictEqual(create.body.title, '生物笔记');
    assert.ok(create.headers.location);

    const list = await agent.get('/api/materials').set(auth());
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.body.total, 1);

    const get = await agent.get('/api/materials/mat_1').set(auth());
    assert.strictEqual(get.status, 200);

    const update = await agent.put('/api/materials/mat_1').set(auth()).send({ title: '生物笔记（修订）' });
    assert.strictEqual(update.status, 200);
    assert.strictEqual(update.body.title, '生物笔记（修订）');
    assert.strictEqual(update.body.subject, '生物');

    const del = await agent.delete('/api/materials/mat_1').set(auth());
    assert.strictEqual(del.status, 204);
    const missing = await agent.get('/api/materials/mat_1').set(auth());
    assert.strictEqual(missing.status, 404);
  });

  await test('重复 id 返回 409', async () => {
    await agent.post('/api/materials').set(auth()).send({ id: 'dup_1', title: 'A', content: 'x' });
    const res = await agent.post('/api/materials').set(auth()).send({ id: 'dup_1', title: 'B', content: 'x' });
    assert.strictEqual(res.status, 409);
    await agent.delete('/api/materials/dup_1').set(auth());
  });

  await test('资料校验：缺少标题返回 400', async () => {
    const res = await agent.post('/api/materials').set(auth()).send({ content: 'x' });
    assert.strictEqual(res.status, 400);
    assert.ok(res.body.error);
  });

  await test('笔记 / 错题 / 易混淆 / 问答 / 学习记录', async () => {
    let res = await agent.post('/api/notes').set(auth()).send({ id: 'note_1', title: '笔记', content: '正文' });
    assert.strictEqual(res.status, 201);

    res = await agent
      .post('/api/mistakes')
      .set(auth())
      .send({
        id: 'mis_1',
        subject: '生物',
        question_type: 'single',
        question: '有氧呼吸主要场所？',
        options: ['细胞质基质', '线粒体'],
        answer_index: 1,
        correct_answer: '线粒体',
        mastered: false
      });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.answer_index, 1);

    res = await agent
      .post('/api/confusions')
      .set(auth())
      .send({
        id: 'con_1',
        subject: '生物',
        concepts: [
          { name: '有氧呼吸', desc: '需要氧气' },
          { name: '无氧呼吸', desc: '不需要氧气' }
        ],
        difference: '是否需要氧气'
      });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.concepts.length, 2);

    res = await agent
      .post('/api/chat-messages')
      .set(auth())
      .send({ id: 'msg_1', role: 'user', content: '问题', sources: [] });
    assert.strictEqual(res.status, 201);

    res = await agent
      .post('/api/study-records')
      .set(auth())
      .send({ id: 'rec_1', type: 'quiz', correct_count: 3, total_count: 4, knowledge_point: '细胞呼吸' });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.correct_count, 3);

    const list = await agent.get('/api/study-records').set(auth());
    assert.strictEqual(list.body.total, 1);
  });

  console.log('\n[4] 学习内容 REST 资源（导图 / 试卷 / 总结 / 抽认卡）');
  await test('思维导图 CRUD', async () => {
    const create = await agent
      .post('/api/mindmaps')
      .set(auth())
      .send({
        id: 'mm_1',
        title: '细胞呼吸导图',
        subject: '生物',
        material_id: 'mat_x',
        knowledge_point: '细胞呼吸',
        payload: { tree: { title: '细胞呼吸', children: [] } }
      });
    assert.strictEqual(create.status, 201);
    assert.strictEqual(create.body.kind, 'mindmap');

    const list = await agent.get('/api/mindmaps').set(auth());
    assert.strictEqual(list.body.total, 1);
    assert.strictEqual(list.body.items[0].id, 'mm_1');

    const update = await agent.put('/api/mindmaps/mm_1').set(auth()).send({ title: '新标题' });
    assert.strictEqual(update.status, 200);
    assert.strictEqual(update.body.title, '新标题');

    const del = await agent.delete('/api/mindmaps/mm_1').set(auth());
    assert.strictEqual(del.status, 204);
    assert.strictEqual((await agent.get('/api/mindmaps/mm_1').set(auth())).status, 404);
  });

  await test('自测题资源与 payload 校验', async () => {
    let res = await agent
      .post('/api/quizzes')
      .set(auth())
      .send({ id: 'qz_1', title: '测试卷', payload: { questions: [{ type: 'judge', question: '1+1=2', answer: 0 }] } });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.kind, 'quiz');

    res = await agent.post('/api/quizzes').set(auth()).send({ id: 'qz_bad', title: '坏试卷', payload: {} });
    assert.strictEqual(res.status, 400);
  });

  await test('章节总结资源', async () => {
    const res = await agent
      .post('/api/summaries')
      .set(auth())
      .send({
        id: 'sum_1',
        title: '总结',
        payload: { sections: [{ title: '第一节', points: ['要点'] }], points: ['要点'] }
      });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.kind, 'summary');
  });

  await test('抽认卡资源', async () => {
    const res = await agent
      .post('/api/flashcards')
      .set(auth())
      .send({ id: 'fc_1', title: '抽认卡', payload: { cards: [{ front: 'Q', back: 'A' }] } });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.kind, 'flashcards');
  });

  await test('不同 kind 的资源互不串台', async () => {
    const res = await agent.get('/api/summaries').set(auth());
    assert.strictEqual(res.body.total, 1);
    const quiz = await agent.get('/api/summaries/sum_1').set(auth());
    assert.strictEqual(quiz.status, 200);
    const wrong = await agent.get('/api/quizzes/sum_1').set(auth());
    assert.strictEqual(wrong.status, 404);
  });

  console.log('\n[5] Bootstrap / 导出 / 导入 / 清空');
  await test('bootstrap 返回全部表与元信息', async () => {
    const res = await agent.get('/api/bootstrap').set(auth());
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.tables.materials);
    assert.ok(res.body.tables.learning_items);
    assert.strictEqual(res.body.meta.database, 'memory');
    assert.ok(res.body.tables.learning_items.length >= 2);
  });

  await test('导出与导入（覆盖）', async () => {
    const exp = await agent.get('/api/export').set(auth());
    assert.strictEqual(exp.status, 200);
    assert.ok(exp.body.tables.notes.length >= 1);

    const imported = await agent.post('/api/import').set(auth()).send({
      tables: {
        notes: [{ id: 'note_imported', title: '导入笔记', content: '来自备份' }],
        materials: []
      }
    });
    assert.strictEqual(imported.status, 200);
    assert.strictEqual(imported.body.counts.notes, 1);
    const boot = await agent.get('/api/bootstrap').set(auth());
    assert.strictEqual(boot.body.tables.notes.length, 1);
    assert.strictEqual(boot.body.tables.notes[0].id, 'note_imported');
  });

  await test('清空云端数据', async () => {
    const res = await agent.delete('/api/data').set(auth());
    assert.strictEqual(res.status, 200);
    const boot = await agent.get('/api/bootstrap').set(auth());
    for (const key of Object.keys(boot.body.tables)) {
      assert.strictEqual(boot.body.tables[key].length, 0, key + ' 未清空');
    }
  });

  await test('AI 状态可读取、未配置时调用返回 503', async () => {
    const status = await agent.get('/api/ai/status').set(auth());
    assert.strictEqual(status.status, 200);
    assert.strictEqual(status.body.configured, false);
    const chat = await agent.post('/api/ai/chat').set(auth()).send({ messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(chat.status, 503);
  });

  await test('未知 API 返回 404，未知资源 id 返回 400', async () => {
    const unknown = await agent.get('/api/nope').set(auth());
    assert.strictEqual(unknown.status, 404);
    const badId = await agent.get('/api/materials/%24bad').set(auth());
    assert.ok(badId.status === 400 || badId.status === 404);
  });

  console.log(`\n完成：${passed} 项通过${failed ? `，${failed} 项失败` : ''}\n`);
  if (failed) process.exitCode = 1;
}

run().catch((e) => {
  console.error('测试启动失败：', e);
  process.exitCode = 1;
});
