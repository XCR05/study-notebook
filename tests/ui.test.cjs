/* =========================================================================
 * UI 集成测试（jsdom + 真实 Express API + MemoryRepo）
 * 运行：node tests/ui.test.cjs
 * -------------------------------------------------------------------------
 * 覆盖：JWT 登录后的初始化、示例资料、工具生成与保存、抽认卡、多题型自测、
 *       判分/错题联动、笔记自动保存、错题复习、易混淆自测、统计、设置。
 * ====================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');
const { createApp } = require('../server/app');
const { MemoryRepo } = require('../server/db/memoryRepo');

const ROOT = path.join(__dirname, '..');
const PASSWORD = 'ui-test-password';
const SCRIPTS = [
  'core.js',
  'config.js',
  'api.js',
  'store.js',
  'ui.js',
  'ai.js',
  'auth.js',
  'app.js',
  'tools.js',
  'quiz-enhanced.js',
  'study.js'
];

const appConfig = {
  env: 'test',
  isProduction: false,
  version: '2.0.0',
  host: '127.0.0.1',
  port: 0,
  trustProxy: false,
  logRequests: false,
  maxBody: '10mb',
  publicDir: path.join(ROOT, 'frontend'),
  database: { driver: 'memory', url: '', ssl: false, sync: false, poolMax: 2, logSql: false },
  auth: {
    appPassword: PASSWORD,
    jwtSecret: 'ui-test-secret-0123456789abcdef',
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

let server;
let BASE;
let TOKEN;
let win;
let doc;
let App;
let Store;
let Tools;
let Quiz;
let Study;
let passed = 0;
let failed = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, message, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      /* 继续等 */
    }
    await sleep(25);
  }
  throw new Error('等待超时：' + (message || fn.toString()));
}

function test(name, fn) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(e && e.stack ? e.stack : e);
    }
  })();
}

function click(el) {
  assert.ok(el, '要点击的元素不存在');
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, view: win }));
}

function setInput(el, value) {
  assert.ok(el, '要填写的元素不存在');
  el.value = value;
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
}

function setSelect(el, value) {
  assert.ok(el, '要选择的下拉框不存在');
  el.value = value;
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

function $(sel, root) {
  return (root || doc).querySelector(sel);
}
function $$(sel, root) {
  return Array.from((root || doc).querySelectorAll(sel));
}

async function startServer() {
  const repo = new MemoryRepo();
  const app = createApp(appConfig, repo);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  BASE = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD })
  }).then((r) => r.json());
  TOKEN = login.token;
}

async function boot() {
  await startServer();
  const html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, {
    url: BASE + '/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  win = dom.window;
  doc = win.document;
  win.fetch = (input, init) => {
    const url = typeof input === 'string' ? new URL(input, BASE).href : input.url;
    return fetch(url, init);
  };
  win.AbortController = AbortController;
  win.scrollTo = () => {};
  win.URL.createObjectURL = () => 'blob:test';
  win.URL.revokeObjectURL = () => {};
  win.Element.prototype.scrollIntoView = function () {};
  win.HTMLAnchorElement.prototype.click = function () {};
  win.addEventListener('error', (e) => console.error('[window error]', e.message));
  win.localStorage.setItem('sn.auth.token', TOKEN);

  for (const file of SCRIPTS) {
    const code = fs.readFileSync(path.join(ROOT, 'frontend', file), 'utf8');
    win.eval(code);
  }
  App = win.SNApp;
  Store = win.SNStore;
  Tools = win.SNTools;
  Quiz = win.SNQuiz;
  Study = win.SNStudy;
  // app.js / auth.js 监听 DOMContentLoaded；jsdom 的 load 已经结束，手动触发一次
  doc.dispatchEvent(new win.Event('DOMContentLoaded'));
  await waitFor(() => Store.ready && !doc.getElementById('app-shell').hidden, '登录并初始化', 8000);
}

function go(tab) {
  App.go(tab);
}

async function run() {
  console.log('\n[1] 初始化与资料库');
  await boot();
  await test('7 个页面与导航渲染完成', () => {
    assert.strictEqual($$('.page').length, 7);
    assert.strictEqual($$('.nav-item').length, 7);
    assert.ok($('#page-materials').classList.contains('active'));
    assert.strictEqual($('#topbar-title').textContent, '资料库');
  });
  await test('空资料库显示引导与示例入口', () => {
    assert.ok($('#empty-demo'), '缺少载入示例按钮');
    assert.ok($('#empty-upload'), '缺少上传按钮');
  });
  await test('载入示例资料', async () => {
    click($('#empty-demo'));
    await waitFor(() => Store.all('materials').length === 2, '示例资料写入');
    assert.strictEqual($$('.material-card').length, 2);
  });
  await test('搜索与科目筛选', async () => {
    setInput($('#material-search'), '辛亥革命');
    await sleep(260);
    assert.strictEqual($$('.material-card').length, 1);
    setInput($('#material-search'), '');
    await sleep(260);
    assert.strictEqual($$('.material-card').length, 2);
  });

  console.log('\n[1b] AI 问答（离线检索）');
  await test('提问返回资料摘录并标注来源', async () => {
    go('chat');
    await waitFor(() => $('#chat-input'), '问答输入框');
    setInput($('#chat-input'), '有氧呼吸的主要场所是哪里？');
    $('#chat-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => $$('.msg.assistant .msg-bubble:not(.typing)').length === 1, 'AI 回答', 8000);
    assert.strictEqual($$('.msg.user').length, 1);
    assert.ok($('.msg.assistant .msg-bubble:not(.typing)').textContent.length > 10);
    assert.ok($('.sources'), '回答缺少来源');
    assert.ok($('.source-item'), '来源列表为空');
  });

  console.log('\n[2] 学习工具');
  await test('打开工具页并选中资料', async () => {
    go('tools');
    await waitFor(() => $('#tool-source') && $('#tool-source').options.length > 0, '资料下拉');
    assert.ok($('#page-tools').classList.contains('active'));
    assert.ok($('#tool-source').value, '未默认选中资料');
  });
  await test('生成并保存思维导图', async () => {
    click($('[data-act=gen-mindmap]'));
    await waitFor(() => $('.mindmap'), '导图渲染');
    assert.ok($$('.mm-root').length >= 1);
    assert.ok($$('.mm-term').length >= 2, '缺少概念节点');
    assert.ok($$('.mm-detail').length >= 2, '缺少概念定义细节');
    click($('[data-act=save-mindmap]'));
    await waitFor(() => Store.all('learning_items').some((x) => x.kind === 'mindmap'), '导图保存');
  });
  await test('生成分章节的详细总结', async () => {
    click($('[data-tool=summary]'));
    await waitFor(() => $('[data-act=gen-summary]'), '总结入口');
    click($('[data-act=gen-summary]'));
    await waitFor(() => $$('.summary-section').length >= 2, '总结章节', 5000);
    assert.ok($$('.summary-terms').length >= 1, '缺少核心概念');
    assert.ok($$('.summary-points').length >= 1, '缺少要点');
    click($('[data-act=save-summary]'));
    await waitFor(() => Store.all('learning_items').some((x) => x.kind === 'summary' && x.payload.sections), '总结保存');
  });
  await test('名词解释专区与专项练习', async () => {
    click($('[data-tool=quiz]'));
    await waitFor(() => $('.term-section'), '名词解释专区');
    assert.ok($$('.term-row').length >= 2, '术语表为空');
    assert.ok($('.term-glossary'), '缺少术语表');
    click($('[data-qact=term-practice]'));
    await waitFor(() => $('.quiz-runner') && Quiz.questions.length > 0, '名词解释练习生成', 6000);
    assert.ok(Quiz.questions.every((q) => q.type === 'term'), '专项练习混入了其他题型');
    assert.ok($('.ref-answer'), '缺少参考答案区');
    Quiz.reset();
    Tools.setTool('quiz');
    await waitFor(() => $('[data-qact=generate]'), '回到出题设置');
  });
  await test('生成抽认卡、翻面、评分与保存', async () => {
    click($('[data-tool=flashcards]'));
    await waitFor(() => $('[data-act=gen-cards]'), '抽认卡入口');
    click($('[data-act=gen-cards]'));
    await waitFor(() => $('.flashcard'), '抽认卡渲染');
    const card = $('.flashcard');
    click(card);
    await waitFor(() => $('.flashcard').classList.contains('flipped'), '翻面');
    assert.ok($('.flash-card') || $('.flashcard'));
    const before = Quiz ? 0 : 0;
    click($('[data-act=rate][data-rate="2"]'));
    await waitFor(() => /2 \//.test($('.flash-progress span').textContent), '进入下一张');
    const cards = Store.all('learning_items').filter((x) => x.kind === 'flashcards');
    click($('[data-act=save-cards]'));
    await waitFor(() => Store.all('learning_items').filter((x) => x.kind === 'flashcards').length > cards.length, '抽认卡保存');
  });
  await test('生成多题型自测卷并作答判分', async () => {
    click($('[data-tool=quiz]'));
    await waitFor(() => $('[data-qact=generate]'), '自测入口');
    $$('input[name=qtype]').forEach((cb) => {
      cb.checked = ['single', 'judge', 'fill'].includes(cb.value);
      cb.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    setInput($('#quiz-count'), '10');
    click($('[data-qact=generate]'));
    await waitFor(() => $('.quiz-runner') && Quiz.questions.length > 0, '生成题目', 8000);
    assert.ok(Quiz.questions.length >= 5, '题量过少');
    assert.ok(Quiz.questions.some((q) => ['single', 'judge', 'fill'].includes(q.type)), '题型不正确');
    const n = Quiz.questions.length;
    for (let i = 0; i < n; i++) {
      const q = Quiz.questions[Quiz.index];
      if (q.type === 'single' || q.type === 'judge' || q.type === 'multiple') {
        const opts = $$('.option[data-qact]');
        assert.ok(opts.length > 0, '选项为空');
        click(opts[0]);
      } else if (q.type === 'fill') {
        setInput($('#quiz-fill'), '不知道');
      } else {
        setInput($('#quiz-subjective'), '我的作答');
      }
      if (Quiz.index < n - 1) click($('[data-qact=next]'));
    }
    click($('[data-qact=submit]'));
    await waitFor(() => $('.quiz-result'), '结果页', 5000);
    assert.ok($$('.result-item').length === n);
    const wrong = $$('.result-item.wrong').length;
    if (wrong > 0) {
      click($('[data-qact=add-all-mistakes]'));
      await waitFor(() => Store.all('mistake_book').length > 0, '错题联动');
    }
  });
  await test('保存试卷到已保存内容', async () => {
    const btn = $('.quiz-result [data-qact=save]');
    assert.ok(btn, '缺少保存按钮');
    click(btn);
    await waitFor(() => Store.all('learning_items').some((x) => x.kind === 'quiz' && x.payload.questions.length), '试卷保存');
  });
  await test('主观题手动标记对错', async () => {
    go('tools');
    Tools.setTool('quiz');
    // 从上一个结果页点“再出一套”，回到出题设置
    if ($('[data-qact=new]')) click($('[data-qact=new]'));
    await waitFor(() => $('input[name=qtype]'), '出题设置');
    // 只选名词解释/简答/论述，出 2 道主观题
    $$('input[name=qtype]').forEach((cb) => {
      cb.checked = ['term', 'short', 'essay'].includes(cb.value);
      cb.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    setInput($('#quiz-count'), '2');
    click($('[data-qact=generate]'));
    await waitFor(() => $('.quiz-runner') && Quiz.questions.length > 0, '主观题生成', 8000);
    for (let i = 0; i < Quiz.questions.length; i++) {
      setInput($('#quiz-subjective'), '自己写的答案');
      if (Quiz.index < Quiz.questions.length - 1) click($('[data-qact=next]'));
    }
    click($('[data-qact=submit]'));
    await waitFor(() => $('.quiz-result'), '主观题结果');
    const mark = $('[data-qact=mark][data-ok="1"]');
    assert.ok(mark, '缺少手动标记按钮');
    click(mark);
    await waitFor(() => $$('.result-status.correct').length > 0, '标记后状态更新');
  });

  console.log('\n[3] 笔记');
  await test('新建笔记并自动保存', async () => {
    go('notes');
    click($('#btn-new-note'));
    await waitFor(() => $('#note-content'), '笔记编辑器');
    setInput($('#note-title'), '我的第一篇笔记');
    setInput($('#note-content'), '# 标题\n\n这是笔记正文，包含 **重点**。');
    await sleep(1000);
    const notes = Store.all('notes');
    assert.strictEqual(notes.length, 1);
    assert.ok(notes[0].content.includes('这是笔记正文'));
    assert.strictEqual(notes[0].title, '我的第一篇笔记');
  });
  await test('Markdown 预览', async () => {
    click($('[data-act=preview]'));
    await waitFor(() => $('.note-preview'), '预览区域');
    assert.ok($('.note-preview h3'), 'Markdown 标题未渲染');
    assert.ok($('.note-preview strong'), '加粗未渲染');
    click($('[data-act=preview]'));
    await waitFor(() => $('#note-content'), '回到编辑');
  });

  console.log('\n[4] 错题本');
  await test('错题统计与列表', async () => {
    go('mistakes');
    const total = Store.all('mistake_book').length;
    assert.ok($$('.mistake-card').length === total || total === 0);
    assert.ok($('#mistake-stats').textContent.includes('错题总数'));
  });
  await test('手动录入错题', async () => {
    const before = Store.all('mistake_book').length;
    click($('#btn-add-mistake'));
    await waitFor(() => $('#ms-question'), '错题表单');
    setInput($('#ms-subject'), '生物');
    setInput($('#ms-kp'), '有氧呼吸');
    setInput($('#ms-question'), '有氧呼吸的主要场所是？');
    setInput($('#ms-my'), '细胞质基质');
    setInput($('#ms-correct'), 'B');
    setInput($('#ms-options'), '细胞质基质\n线粒体\n叶绿体\n细胞核');
    setInput($('#ms-reason'), '把场所记混了');
    click($('[data-act=save]'));
    await waitFor(() => Store.all('mistake_book').length === before + 1, '错题保存');
    await waitFor(() => $$('.mistake-card').length === before + 1, '错题列表刷新');
  });
  await test('错题复习：作答、判分、间隔重复', async () => {
    const target = Store.all('mistake_book').find((m) => m.source === 'manual' && m.question === '有氧呼吸的主要场所是？');
    assert.ok(target, '没找到刚录入的错题');
    Study.startReview([target]);
    await waitFor(() => $('.review-options .option'), '复习选项');
    const opts = $$('.review-options .option');
    assert.ok(opts.length >= 2);
    click(opts[1]); // B 线粒体
    click($('[data-ract=submit]'));
    await waitFor(() => $('.review-feedback'), '复习反馈');
    assert.ok($('.review-feedback').textContent.includes('答对了'));
    const after = Store.get('mistake_book', target.id);
    assert.strictEqual(after.mastered, true);
    assert.ok(after.next_review_at);
    click($('[data-ract=next]'));
    if ($('[data-ract=close]')) click($('[data-ract=close]'));
    await sleep(250);
  });
  await test('填空题错题复习自动判分', async () => {
    const CORE = win.SNCore;
    const row = Store.put('mistake_book', {
      subject: '生物',
      knowledge_point: '细胞呼吸',
      question_type: 'fill',
      question: '细胞呼吸释放的能量主要用于生成____。',
      my_answer: '水',
      correct_answer: 'ATP',
      reason: '忘记 ATP',
      options: [],
      mastered: false,
      stage: 0,
      review_count: 0,
      next_review_at: CORE.nowISO()
    });
    Study.startReview([row]);
    await waitFor(() => $('#review-input'), '填空复习输入框');
    setInput($('#review-input'), 'ATP');
    click($('[data-ract=submit]'));
    await waitFor(() => $('.review-feedback'), '填空复习反馈');
    assert.ok($('.review-feedback').textContent.includes('答对了'), '填空题判分失败');
    assert.strictEqual(Store.get('mistake_book', row.id).mastered, true);
    click($('[data-ract=next]'));
    if ($('[data-ract=close]')) click($('[data-ract=close]'));
    await sleep(250);
  });

  console.log('\n[5] 易混淆知识点');
  await test('新增对比并生成口诀', async () => {
    go('confusions');
    click($('#btn-add-confusion'));
    await waitFor(() => $('#cf-diff'), '对比表单');
    setInput($('#cf-subject'), '生物');
    const names = $$('.concept-name');
    const descs = $$('.concept-desc');
    setInput(names[0], '有氧呼吸');
    setInput(descs[0], '需要氧气，主要在线粒体中进行，产生大量 ATP。');
    setInput(names[1], '无氧呼吸');
    setInput(descs[1], '不需要氧气，在细胞质基质中进行，产生乳酸或酒精。');
    setInput($('#cf-diff'), '是否需要氧气以及发生的场所不同');
    setInput($('#cf-pitfalls'), '容易把场所记混');
    click($('#gen-mnemonic'));
    await waitFor(() => $('#cf-mnemonic').value.length > 0, '口诀生成');
    click($('[data-act=save]'));
    await waitFor(() => Store.all('confusion_pairs').length === 1, '对比保存');
    await waitFor(() => $$('.confusion-card').length === 1, '对比卡片');
  });
  await test('混淆点自测', async () => {
    click($('#btn-confusion-test'));
    await waitFor(() => $('.test-options .test-option'), '自测题');
    click($('.test-options .test-option'));
    await waitFor(() => $('.review-feedback'), '自测反馈');
    assert.ok($('.review-feedback').textContent.length > 0);
  });
  await test('标记已分清', async () => {
    click($('[data-tact=close]'));
    await sleep(250);
    click($('[data-cact=master]'));
    await waitFor(() => Store.all('confusion_pairs')[0].mastered === true, '标记已分清');
  });

  console.log('\n[6] 统计与设置');
  await test('统计页渲染 KPI 与图表', async () => {
    go('stats');
    await waitFor(() => $$('.kpi-card').length === 5, 'KPI');
    assert.strictEqual($$('.week-col').length, 7);
    assert.ok($('#weak-points').textContent.length > 0);
  });
  await test('设置弹窗可打开并包含云端账号与 AI 分区', async () => {
    click($('#btn-settings'));
    await waitFor(() => $('.modal'), '设置弹窗');
    assert.ok($('#st-logout'));
    assert.ok($('#st-sync'));
    assert.ok($('#st-ai-base'));
    assert.ok($('#st-export'));
    click($('.modal-close'));
  });
  await test('导出接口不报错', () => {
    assert.doesNotThrow(() => {
      win.eval('SNCore.exportMistakesMarkdown(SNStore.all("mistake_book"))');
      win.eval('SNCore.exportConfusionsMarkdown(SNStore.all("confusion_pairs"))');
    });
  });

  console.log(`\n完成：${passed} 项通过${failed ? `，${failed} 项失败` : ''}\n`);
  win.close();
  if (server) server.close();
  if (failed) process.exitCode = 1;
}

run().catch((e) => {
  console.error('测试启动失败：', e);
  process.exitCode = 1;
});
