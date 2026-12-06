/* =========================================================================
 * server/db/memoryRepo.js —— 仅用于开发演示 / 自动化测试的内存实现
 * 生产环境禁止使用（config.validateConfig 会拦截）。
 * ====================================================================== */
'use strict';

const crypto = require('node:crypto');
const { TABLES } = require('./tables');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

class MemoryRepo {
  constructor(seed) {
    this.driver = 'memory';
    this.tables = {};
    for (const table of TABLES) this.tables[table] = [];
    if (seed) {
      for (const table of TABLES) {
        if (Array.isArray(seed[table])) this.tables[table] = clone(seed[table]);
      }
    }
  }

  async bootstrap() {
    return clone(this.tables);
  }

  async list(table, options) {
    const opts = options || {};
    let rows = this.tables[table] || [];
    if (opts.where) {
      for (const key of ['kind', 'subject', 'type']) {
        if (opts.where[key] != null && opts.where[key] !== '') {
          rows = rows.filter((row) => row[key] === opts.where[key]);
        }
      }
    }
    rows = rows.slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), 2000);
    return clone(rows.slice(0, limit));
  }

  async get(table, id) {
    const row = (this.tables[table] || []).find((x) => x.id === String(id));
    return row ? clone(row) : null;
  }

  async create(table, data) {
    const now = new Date().toISOString();
    const row = Object.assign({}, data, {
      id: data.id || crypto.randomUUID(),
      created_at: now,
      updated_at: now
    });
    this.tables[table].push(row);
    return clone(row);
  }

  async update(table, id, patch) {
    const rows = this.tables[table] || [];
    const idx = rows.findIndex((x) => x.id === String(id));
    if (idx < 0) return null;
    const row = Object.assign({}, rows[idx], patch, {
      id: rows[idx].id,
      created_at: rows[idx].created_at,
      updated_at: new Date().toISOString()
    });
    rows[idx] = row;
    return clone(row);
  }

  async remove(table, id) {
    const rows = this.tables[table] || [];
    const before = rows.length;
    this.tables[table] = rows.filter((x) => x.id !== String(id));
    return this.tables[table].length !== before;
  }

  async clearAll() {
    for (const table of TABLES) this.tables[table] = [];
  }

  async replaceAll(tables) {
    for (const table of TABLES) {
      this.tables[table] = Array.isArray(tables[table]) ? clone(tables[table]) : [];
    }
    return this.counts();
  }

  async counts() {
    const counts = {};
    for (const table of TABLES) counts[table] = this.tables[table].length;
    return counts;
  }

  async close() {}
}

module.exports = { MemoryRepo };
