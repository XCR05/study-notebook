/* =========================================================================
 * frontend/api.js —— 与后端 REST API 通讯
 * 所有持久化操作都走这里；前端不再直接读写本地数据库。
 * ====================================================================== */
(function () {
  'use strict';

  const CFG = window.SN_CONFIG || {};
  const TOKEN_KEY = 'sn.auth.token';

  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.data = data;
    }
  }

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  }

  function apiRoot() {
    let base = String(CFG.apiBase || '').trim().replace(/\/+$/, '');
    if (!base) return '/api';
    if (/\/api$/i.test(base)) return base;
    return base + '/api';
  }

  async function request(path, options) {
    const opts = options || {};
    const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.auth !== false) {
      const token = getToken();
      if (token) headers.Authorization = 'Bearer ' + token;
    }

    let response;
    try {
      response = await fetch(apiRoot() + path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        cache: 'no-store'
      });
    } catch (e) {
      throw new ApiError('无法连接服务器，请检查网络或服务是否启动', 0, null);
    }

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = { raw: text };
      }
    }

    if (!response.ok) {
      if (response.status === 401 && opts.auth !== false) {
        setToken('');
        window.dispatchEvent(new CustomEvent('sn:auth-expired'));
      }
      const message = (data && data.error) || `请求失败（HTTP ${response.status}）`;
      throw new ApiError(message, response.status, data);
    }
    return data;
  }

  const Api = {
    ApiError,
    root: apiRoot,
    token: getToken,
    setToken,

    login(password) {
      return request('/auth/login', {
        method: 'POST',
        auth: false,
        body: { password }
      });
    },

    me() {
      return request('/auth/me');
    },

    logout() {
      return request('/auth/logout', { method: 'POST' }).catch(() => null);
    },

    bootstrap() {
      return request('/bootstrap');
    },

    meta() {
      return request('/meta');
    },

    /** 通用资源：materials / notes / mistakes / confusions / chat-messages / study-records */
    saveResource(resource, row, isNew) {
      const path = '/' + resource + (isNew ? '' : '/' + encodeURIComponent(row.id));
      return request(path, { method: isNew ? 'POST' : 'PUT', body: row });
    },

    removeResource(resource, id) {
      return request('/' + resource + '/' + encodeURIComponent(id), { method: 'DELETE' });
    },

    /** 学习内容：mindmap / quiz / summary / flashcards */
    saveLearning(row, isNew) {
      const map = {
        mindmap: 'mindmaps',
        quiz: 'quizzes',
        summary: 'summaries',
        flashcards: 'flashcards'
      };
      const resource = map[row.kind];
      if (!resource) throw new ApiError('未知的学习内容类型：' + row.kind, 400, null);
      const path = '/' + resource + (isNew ? '' : '/' + encodeURIComponent(row.id));
      return request(path, { method: isNew ? 'POST' : 'PUT', body: row });
    },

    removeLearning(row) {
      const map = {
        mindmap: 'mindmaps',
        quiz: 'quizzes',
        summary: 'summaries',
        flashcards: 'flashcards'
      };
      const resource = map[row.kind];
      if (!resource) throw new ApiError('未知的学习内容类型：' + row.kind, 400, null);
      return request('/' + resource + '/' + encodeURIComponent(row.id), { method: 'DELETE' });
    },

    exportAll() {
      return request('/export');
    },

    importAll(payload) {
      return request('/import', { method: 'POST', body: payload });
    },

    clearAll() {
      return request('/data', { method: 'DELETE' });
    },

    aiChat(body) {
      return request('/ai/chat', { method: 'POST', body });
    },

    aiStatus() {
      return request('/ai/status');
    }
  };

  window.SNApi = Api;
})();
