/* =========================================================================
 * server/db/index.js —— 数据库连接工厂
 * 生产：PostgreSQL（Neon / Supabase / Railway / RDS / 自建）
 * 开发/测试：可显式使用内存仓库，方便没有数据库时启动
 * ====================================================================== */
'use strict';

const { Sequelize } = require('sequelize');
const { defineModels } = require('./models');
const { SequelizeRepo } = require('./sequelizeRepo');
const { MemoryRepo } = require('./memoryRepo');

async function createRepository(config) {
  if (config.database.driver === 'memory') {
    if (config.isProduction) {
      throw new Error('生产环境禁止使用内存数据库，请配置 DATABASE_URL');
    }
    console.warn('[db] 使用内存数据库（仅开发演示，重启后数据清空）');
    return new MemoryRepo();
  }

  if (!config.database.url) {
    throw new Error('缺少 DATABASE_URL，请参考 .env.example 配置 PostgreSQL 连接串');
  }

  const sequelize = new Sequelize(config.database.url, {
    dialect: 'postgres',
    logging: config.database.logSql ? (sql) => console.log('[sql]', sql) : false,
    dialectOptions: config.database.ssl
      ? { ssl: { require: true, rejectUnauthorized: false } }
      : {},
    pool: {
      max: config.database.poolMax,
      min: 0,
      acquire: 30000,
      idle: 10000
    },
    define: { freezeTableName: true }
  });

  try {
    await sequelize.authenticate();
    console.log('[db] PostgreSQL 连接成功');
  } catch (e) {
    await sequelize.close().catch(() => {});
    const err = new Error(
      '无法连接 PostgreSQL。请检查 DATABASE_URL、数据库是否已启动、是否需要 DB_SSL=true。原始错误：' + e.message
    );
    err.code = 'DB_CONNECT_FAILED';
    throw err;
  }

  const models = defineModels(sequelize);
  if (config.database.sync) {
    await sequelize.sync();
    console.log('[db] 数据表已同步');
  }

  return new SequelizeRepo(sequelize, models);
}

module.exports = { createRepository };
