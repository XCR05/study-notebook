/* =========================================================================
 * EdgeOne 函数入口本地验收：
 *   模拟 /api/* 请求 → cloud-functions/api/[[default]].js → Express API
 * 运行：node tests/edgeone.test.mjs
 * 需要本地 PostgreSQL 与 .env 已配置（与 npm start 相同）。
 * ====================================================================== */
import http from 'node:http';
import assert from 'node:assert';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-edgeone.cjs')], { stdio: 'inherit' });

const { default: app } = await import('../cloud-functions/api/[[default]].js');
const password = process.env.APP_PASSWORD || 'study-130527c7';

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

try {
  let res = await fetch(base + '/api/health');
  console.log('health', res.status, await res.text());
  assert.strictEqual(res.status, 200);

  res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const login = await res.json();
  console.log('login', res.status, login.user);
  assert.strictEqual(res.status, 200);
  assert.ok(login.token);

  res = await fetch(base + '/api/bootstrap', {
    headers: { Authorization: 'Bearer ' + login.token }
  });
  const boot = await res.json();
  console.log('bootstrap', res.status, Object.keys(boot.tables || {}));
  assert.strictEqual(res.status, 200);
  assert.ok(boot.tables.materials);

  // 兼容未剥 /api 前缀的调用
  res = await fetch(base + '/health');
  assert.strictEqual(res.status, 200);
  console.log('EdgeOne function entry OK');
} finally {
  await new Promise((resolve) => server.close(resolve));
}

process.exit(0);
