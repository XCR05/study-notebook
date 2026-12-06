'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'server');
const DEST = path.join(ROOT, 'cloud-functions', 'server');

fs.rmSync(DEST, { recursive: true, force: true });
fs.cpSync(SRC, DEST, { recursive: true });

// 后端仍是 CommonJS，需要单独标记
fs.writeFileSync(
  path.join(DEST, 'package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n'
);

console.log('[edgeone] 已同步 server/ → cloud-functions/server/');
