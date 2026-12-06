/* =========================================================================
 * frontend/auth.js —— 平台访问密码 / JWT 登录
 * ====================================================================== */
(function () {
  'use strict';

  const Api = window.SNApi;

  const Auth = {
    user: null,
    connectionError: '',
    _onSuccess: null,
    _bound: false,

    init() {
      if (this._bound) return;
      this._bound = true;
      const form = document.getElementById('auth-form');
      if (!form) return;
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submit();
      });
      window.addEventListener('sn:auth-expired', () => {
        if (!document.getElementById('auth-gate').hidden) return;
        this.showLogin(() => window.location.reload(), '登录已过期，请重新输入访问密码');
      });
    },

    async ensure() {
      if (!Api.token()) return false;
      try {
        const data = await Api.me();
        this.user = data.user || { id: 'owner' };
        this.connectionError = '';
        return true;
      } catch (e) {
        if (e.status === 401) {
          Api.setToken('');
          return false;
        }
        this.connectionError = e.message || '无法连接服务器';
        return false;
      }
    },

    showLogin(onSuccess, message) {
      this._onSuccess = onSuccess || this._onSuccess;
      const gate = document.getElementById('auth-gate');
      const app = document.getElementById('app-shell');
      const password = document.getElementById('auth-password');
      const error = document.getElementById('auth-error');
      const submit = document.getElementById('auth-submit');
      if (gate) gate.hidden = false;
      if (app) app.hidden = true;
      if (password) {
        password.value = '';
        setTimeout(() => password.focus(), 80);
      }
      if (error) error.textContent = message || this.connectionError || '';
      if (submit) {
        submit.disabled = false;
        submit.textContent = '进入平台';
      }
    },

    hide() {
      const gate = document.getElementById('auth-gate');
      const app = document.getElementById('app-shell');
      if (gate) gate.hidden = true;
      if (app) app.hidden = false;
    },

    async submit() {
      const password = document.getElementById('auth-password');
      const error = document.getElementById('auth-error');
      const submit = document.getElementById('auth-submit');
      const value = password ? password.value : '';
      if (!value) {
        if (error) error.textContent = '请输入访问密码';
        return;
      }
      if (submit) {
        submit.disabled = true;
        submit.textContent = '验证中…';
      }
      if (error) error.textContent = '';
      try {
        const result = await Api.login(value);
        Api.setToken(result.token);
        this.user = result.user;
        this.hide();
        if (typeof this._onSuccess === 'function') {
          const fn = this._onSuccess;
          this._onSuccess = null;
          await fn();
        }
      } catch (e) {
        if (error) error.textContent = e.message || '登录失败';
        if (submit) {
          submit.disabled = false;
          submit.textContent = '进入平台';
        }
        if (password) password.select();
      }
    },

    async logout() {
      try {
        await Api.logout();
      } catch (e) {
        /* 忽略 */
      }
      Api.setToken('');
      window.location.reload();
    }
  };

  window.SNAuth = Auth;
  document.addEventListener('DOMContentLoaded', () => Auth.init());
})();
