/* 开发验收：登录 → 云端 bootstrap → 载入示例 → 生成导图（真实浏览器 + CDP） */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9351;
const BASE = 'http://127.0.0.1:8787';
const PASSWORD = process.env.PREVIEW_PASSWORD || 'study-130527c7';
const OUT = __dirname;
const PROFILE = path.join(OUT, 'profile-smoke');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 清空测试数据（内存库），让首页是空状态
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD })
  }).then((r) => r.json());
  await fetch(BASE + '/api/data', {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + login.token }
  });

  fs.rmSync(PROFILE, { recursive: true, force: true });
  const proc = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--window-size=1440,1100',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  try {
    let version = null;
    for (let i = 0; i < 100 && !version; i++) {
      try {
        version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json());
      } catch (e) {
        await sleep(150);
      }
    }
    if (!version) throw new Error('Edge CDP 未启动');
    const targets = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push((d.exception && d.exception.description) || d.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
      }
    });
    const send = (method, params) =>
      new Promise((resolve, reject) => {
        const mid = ++id;
        pending.set(mid, { resolve, reject });
        ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
      });
    const evaluate = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text + ' ' + JSON.stringify(res.exceptionDetails.exception));
      return res.result.value;
    };
    const shot = async (name) => {
      const res = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(res.data, 'base64'));
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE + '/' });
    await sleep(1800);

    const before = await evaluate(`({
      gateVisible: !document.querySelector('#auth-gate').hidden,
      appHidden: document.querySelector('#app-shell').hidden,
      hasPassword: !!document.querySelector('#auth-password')
    })`);
    console.log('LOGIN_PAGE', JSON.stringify(before));
    await shot('01-login.png');

    await evaluate(`(() => {
      const input = document.querySelector('#auth-password');
      input.value = ${JSON.stringify(PASSWORD)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#auth-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    await sleep(2500);

    const state = await evaluate(`({
      gateHidden: document.querySelector('#auth-gate').hidden,
      appVisible: !document.querySelector('#app-shell').hidden,
      ready: window.SNStore && SNStore.ready,
      connected: window.SNStore && SNStore.connected,
      mode: window.SNStore && SNStore.mode,
      database: window.SNStore && SNStore.meta && SNStore.meta.database,
      status: document.querySelector('#status-pill').textContent.trim(),
      listLength: document.querySelector('#material-list').innerHTML.length
    })`);
    console.log('APP_STATE', JSON.stringify(state, null, 2));
    await shot('02-home.png');

    await evaluate(`document.querySelector('#empty-demo').click()`);
    await sleep(1500);
    const count = await evaluate(`window.SNStore.all('materials').length`);
    console.log('MATERIALS', count);
    await shot('03-home-demo.png');

    await evaluate(`window.SNApp.go('tools')`);
    await sleep(800);
    await evaluate(`document.querySelector('[data-act=gen-mindmap]').click()`);
    await sleep(1200);
    await shot('04-tools-mindmap.png');

    await evaluate(`document.querySelector('[data-tool=quiz]').click()`);
    await sleep(600);
    await shot('05-quiz-setup.png');

    await evaluate(`window.SNApp.go('stats')`);
    await sleep(700);
    await shot('06-stats.png');

    console.log('ERRORS', JSON.stringify(errors, null, 2));
    console.log('DONE');
    ws.close();
  } finally {
    proc.kill();
    await sleep(500);
    fs.rmSync(PROFILE, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('SMOKE FAILED', e);
  process.exit(1);
});
