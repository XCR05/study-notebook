/* =========================================================================
 * server/db/sequelizeRepo.js —— Sequelize 数据访问层
 * 路由不直接操作模型，统一走 Repository，方便测试时替换成内存实现。
 * ====================================================================== */
'use strict';

const crypto = require('node:crypto');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

class SequelizeRepo {
  constructor(sequelize, models) {
    this.sequelize = sequelize;
    this.models = models;
    this.driver = 'postgres';
  }

  model(table) {
    const m = this.models[table];
    if (!m) {
      const err = new Error('未知数据表：' + table);
      err.status = 400;
      throw err;
    }
    return m;
  }

  /** 只保留模型中存在的字段，防止请求体注入未知列 */
  clean(table, data, includeTimestamps) {
    const attributes = this.model(table).rawAttributes;
    const out = {};
    for (const key of Object.keys(attributes)) {
      if (!includeTimestamps && (key === 'created_at' || key === 'updated_at')) continue;
      if (Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined) {
        out[key] = data[key];
      }
    }
    return out;
  }

  async bootstrap() {
    const tables = {};
    for (const table of Object.keys(this.models)) {
      tables[table] = await this.model(table).findAll({ raw: true, order: [['updated_at', 'DESC']] });
    }
    return clone(tables);
  }

  async list(table, options) {
    const opts = options || {};
    const where = {};
    if (opts.where) {
      for (const key of ['kind', 'subject', 'type']) {
        if (opts.where[key] != null && opts.where[key] !== '') where[key] = opts.where[key];
      }
    }
    const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), 2000);
    return clone(
      await this.model(table).findAll({
        where,
        limit,
        raw: true,
        order: [['updated_at', 'DESC']]
      })
    );
  }

  async get(table, id) {
    const row = await this.model(table).findByPk(String(id), { raw: true });
    return row ? clone(row) : null;
  }

  async create(table, data) {
    const id = data.id || crypto.randomUUID();
    const row = await this.model(table).create(
      Object.assign(this.clean(table, data, false), { id })
    );
    return clone(row.toJSON());
  }

  async update(table, id, patch) {
    const model = this.model(table);
    const row = await model.findByPk(String(id));
    if (!row) return null;
    row.set(this.clean(table, patch, false));
    await row.save();
    return clone(row.toJSON());
  }

  async remove(table, id) {
    const count = await this.model(table).destroy({ where: { id: String(id) } });
    return count > 0;
  }

  async clearAll() {
    const transaction = await this.sequelize.transaction();
    try {
      for (const table of Object.keys(this.models)) {
        await this.model(table).destroy({ where: {}, transaction });
      }
      await transaction.commit();
    } catch (e) {
      await transaction.rollback();
      throw e;
    }
  }

  async replaceAll(tables) {
    const transaction = await this.sequelize.transaction();
    try {
      for (const table of Object.keys(this.models)) {
        await this.model(table).destroy({ where: {}, transaction });
        const rows = Array.isArray(tables[table]) ? tables[table] : [];
        if (!rows.length) continue;
        await this.model(table).bulkCreate(
          rows.map((row) => this.clean(table, row, true)),
          { transaction, validate: false, hooks: false, returning: false }
        );
      }
      await transaction.commit();
    } catch (e) {
      await transaction.rollback();
      throw e;
    }
    return this.counts();
  }

  async counts() {
    const counts = {};
    for (const table of Object.keys(this.models)) counts[table] = await this.model(table).count();
    return counts;
  }

  async close() {
    await this.sequelize.close();
  }
}

module.exports = { SequelizeRepo };
