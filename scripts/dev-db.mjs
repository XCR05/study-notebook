#!/usr/bin/env node
/* =========================================================================
 * scripts/dev-db.mjs —— 本机开发用嵌入式 PostgreSQL
 * 仅开发使用；生产请用 Neon / Supabase / Railway / 自建 PostgreSQL。
 *
 * 启动：npm run db:start
 * 默认端口 55432，数据目录 .pgdata，数据库 study_notebook
 * ====================================================================== */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = path.join(ROOT, '.pgdata');
const PORT = Number(process.env.DEV_DB_PORT || 55432);
const DATABASE = process.env.DEV_DB_NAME || 'study_notebook';

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true,
    autoRehydrateSymlinks: true
  });

  console.log('[dev-db] 初始化集群…');
  try {
    await pg.initialise();
  } catch (e) {
    console.log('[dev-db] 集群已存在，继续启动：' + e.message);
  }

  await pg.start();
  try {
    await pg.createDatabase(DATABASE);
    console.log(`[dev-db] 已创建数据库 ${DATABASE}`);
  } catch (e) {
    console.log(`[dev-db] 数据库 ${DATABASE} 已存在`);
  }

  console.log('');
  console.log('  🐘 本地 PostgreSQL 已启动');
  console.log(`  DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:${PORT}/${DATABASE}`);
  console.log('  把上面这行写入 .env，并将 DB_DRIVER 改为 postgres');
  console.log('  按 Ctrl+C 停止（数据保留在 .pgdata/）');
  console.log('');

  const stop = async () => {
    console.log('\n[dev-db] 正在停止…');
    try {
      await pg.stop();
    } catch (e) {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  setInterval(() => {}, 1 << 30);
}

main().catch((e) => {
  console.error('[dev-db] 启动失败：', e);
  process.exit(1);
});
