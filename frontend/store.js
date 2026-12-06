/* =========================================================================
 * frontend/store.js —— API 驱动的数据层（平台模式）
 * -------------------------------------------------------------------------
 * 与旧版区别：
 *   · 不再使用 IndexedDB / localStorage 存业务数据；
 *   · 启动时从 GET /api/bootstrap 拉取云端数据；
 *   · 所有增删改通过 REST API 写回 PostgreSQL；
 *   · 内存缓存只用于界面即时渲染（乐观更新），失败会回滚。
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Api = window.SNApi;
  const CFG = window.SN_CONFIG || {};

  const TABLES = [
    'materials',
    'notes',
    'learning_items',
    'study_records',
    'chat_messages',
    'mistake_book',
    'confusion_pairs'
  ];

  const TABLE_LABEL = {
    materials: '资料',
    notes: '笔记',
    learning_items: '学习内容',
    study_records: '学习记录',
    chat_messages: '问答记录',
    mistake_book: '错题',
    confusion_pairs: '易混淆知识点'
  };

  // 通用表 → REST 资源
  const RESOURCES = {
    materials: 'materials',
    notes: 'notes',
    mistake_book: 'mistakes',
    confusion_pairs: 'confusions',
    chat_messages: 'chat-messages',
    study_records: 'study-records'
  };

  const SETTINGS_KEY = 'sn.settings.v2';

  function safeParse(raw, fallback) {
    try {
      const v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function defaultSettings() {
    return {
      aiBaseUrl: (CFG.ai && CFG.ai.baseUrl) || '',
      aiKey: (CFG.ai && CFG.ai.apiKey) || '',
      aiModel: (CFG.ai && CFG.ai.model) || 'deepseek-chat',
      aiTemperature: CFG.ai && CFG.ai.temperature != null ? CFG.ai.temperature : 0.3,
      aiUseServer: !!(CFG.ai && CFG.ai.useServer),
      lastChatScope: 'all',
      lastTab: 'materials'
    };
  }

  function loadSettings() {
    let saved = {};
    try {
      saved = safeParse(localStorage.getItem(SETTINGS_KEY), {});
    } catch (e) {
      saved = {};
    }
    return Object.assign(defaultSettings(), saved || {});
  }

  const Store = {
    TABLES,
    TABLE_LABEL,
    mode: 'server',
    connected: false,
    serverError: '',
    serverAI: null,
    settings: defaultSettings(),
    data: {},
    lastSyncAt: '',
    ready: false,
    meta: null,
    _listeners: new Set(),
    _queues: new Map(),

    /** 同一行的写操作串行化，避免“先 POST 后立刻 PUT”造成 404 */
    _enqueue(key, fn) {
      const previous = this._queues.get(key) || Promise.resolve();
      const next = previous.then(fn, fn);
      this._queues.set(
        key,
        next.finally(() => {
          if (this._queues.get(key) === next) this._queues.delete(key);
        })
      );
      return next;
    },

    async init() {
      this.settings = loadSettings();
      for (const table of TABLES) this.data[table] = [];
      await this.refresh();
      this.ready = true;
      return this;
    },

    /** 从 `/api/bootstrap` 重新拉取全部云端数据 */
    async refresh() {
      const payload = await Api.bootstrap();
      const tables = (payload && payload.tables) || {};
      for (const table of TABLES) {
        this.data[table] = Array.isArray(tables[table]) ? tables[table] : [];
      }
      this.meta = (payload && payload.meta) || null;
      this.serverAI = !!(this.meta && this.meta.ai);
      this.connected = true;
      this.serverError = '';
      this.lastSyncAt = CORE.nowISO();
      this.emit({ type: 'refresh', meta: this.meta });
      return this;
    },

    /** 供 AI 模块拼接代理地址 */
    apiBase() {
      return Api.root();
    },

    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    },

    emit(event) {
      for (const fn of this._listeners) {
        try {
          fn(event || {});
        } catch (e) {
          console.warn('[store] 订阅回调出错', e);
        }
      }
    },

    all(table) {
      return TABLES.includes(table) ? this.data[table].slice() : [];
    },

    get(table, id) {
      if (!TABLES.includes(table)) return null;
      return this.data[table].find((row) => row.id === id) || null;
    },

    /**
     * 新增/更新。返回乐观更新后的行（旧界面依赖同步返回值）。
     * 后台异步写 API；失败会回滚并触发 save-error。
     */
    put(table, row) {
      if (!TABLES.includes(table)) throw new Error('未知数据表：' + table);
      const now = CORE.nowISO();
      const id = row.id || CORE.uid(table.slice(0, 3) + '_');
      const list = this.data[table];
      const idx = list.findIndex((r) => r.id === id);
      const existing = idx >= 0 ? list[idx] : null;
      const merged = Object.assign({}, existing || {}, row, {
        id,
        created_at: (existing && existing.created_at) || row.created_at || now,
        updated_at: now
      });
      if (idx >= 0) list[idx] = merged;
      else list.push(merged);
      this.emit({ type: 'change', table, row: merged, optimistic: true });
      this._enqueue(`${table}:${id}`, () => this._persist(table, merged, !existing, existing));
      return merged;
    },

    async _persist(table, row, isNew, previous) {
      try {
        let saved;
        if (table === 'learning_items') saved = await Api.saveLearning(row, isNew);
        else saved = await Api.saveResource(RESOURCES[table], row, isNew);

        const list = this.data[table];
        const idx = list.findIndex((r) => r.id === row.id);
        if (idx >= 0) list[idx] = saved;
        else list.push(saved);
        this.connected = true;
        this.serverError = '';
        this.lastSyncAt = CORE.nowISO();
        this.emit({ type: 'change', table, row: saved, remote: true });
        this.emit({ type: 'saved', table, row: saved });
      } catch (e) {
        this.connected = false;
        this.serverError = e.message || String(e);
        const list = this.data[table];
        const idx = list.findIndex((r) => r.id === row.id);
        if (isNew) {
          if (idx >= 0) list.splice(idx, 1);
        } else if (previous) {
          if (idx >= 0) list[idx] = previous;
        }
        this.emit({ type: 'change', table });
        this.emit({ type: 'save-error', table, error: e });
      }
    },

    remove(table, id) {
      if (!TABLES.includes(table)) return false;
      const list = this.data[table];
      const idx = list.findIndex((r) => r.id === id);
      if (idx < 0) return false;
      const previous = list[idx];
      list.splice(idx, 1);
      this.emit({ type: 'change', table, id, removed: true });
      this._enqueue(`${table}:${id}`, () => this._removeRemote(table, previous));
      return true;
    },

    async _removeRemote(table, row) {
      try {
        if (table === 'learning_items') await Api.removeLearning(row);
        else await Api.removeResource(RESOURCES[table], row.id);
        this.connected = true;
        this.serverError = '';
        this.lastSyncAt = CORE.nowISO();
        this.emit({ type: 'removed', table, row });
      } catch (e) {
        this.connected = false;
        this.serverError = e.message || String(e);
        this.data[table].push(row);
        this.emit({ type: 'change', table });
        this.emit({ type: 'save-error', table, error: e });
      }
    },

    /** 兼容旧调用 */
    bulkPut(table, rows) {
      if (!TABLES.includes(table)) throw new Error('未知数据表：' + table);
      for (const row of rows || []) {
        const idx = this.data[table].findIndex((r) => r.id === row.id);
        if (idx >= 0) this.data[table][idx] = Object.assign({}, this.data[table][idx], row);
        else this.data[table].push(Object.assign({}, row));
      }
      this.emit({ type: 'change', table });
    },

    async flush() {
      // 写操作是即时发起的，不需要额外 flush
    },

    async syncNow() {
      try {
        await this.refresh();
        this.emit({ type: 'sync', at: this.lastSyncAt });
        return { ok: true, at: this.lastSyncAt };
      } catch (e) {
        this.connected = false;
        this.serverError = e.message;
        this.emit({ type: 'sync-error', error: e.message });
        return { ok: false, message: e.message };
      }
    },

    pendingCount() {
      return 0;
    },

    saveSettings(patch) {
      this.settings = Object.assign({}, this.settings, patch || {});
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      } catch (e) {
        console.warn('[store] 设置保存失败', e);
      }
      this.emit({ type: 'settings', settings: this.settings });
      return this.settings;
    },

    exportAll() {
      return {
        app: 'study-notebook',
        version: (CFG && CFG.version) || '1.0.0',
        exportedAt: CORE.nowISO(),
        tables: JSON.parse(JSON.stringify(this.data))
      };
    },

    async importAll(payload) {
      await Api.importAll(payload);
      await this.refresh();
      this.emit({ type: 'imported' });
      return true;
    },

    async clearAll() {
      await Api.clearAll();
      for (const table of TABLES) this.data[table] = [];
      this.emit({ type: 'refresh' });
    },

    status() {
      if (this.serverError) return { kind: 'warn', text: '同步异常' };
      if (this.connected) return { kind: 'ok', text: '云端已同步' };
      return { kind: 'local', text: '连接中' };
    }
  };

  window.SNStore = Store;
})();
