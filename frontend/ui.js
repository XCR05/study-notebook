/* =========================================================================
 * ui.js —— 通用界面小工具
 * 包括：DOM 选择、HTML 转义、图标、Toast、弹窗、确认框、Markdown 渲染、下载
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const $ = (sel, root) => {
    const base = root || (typeof document !== 'undefined' ? document : null);
    return base ? base.querySelector(sel) : null;
  };
  const $$ = (sel, root) => {
    const base = root || (typeof document !== 'undefined' ? document : null);
    return base ? Array.from(base.querySelectorAll(sel)) : [];
  };

  /** HTML 转义，所有用户输入/资料内容在插入 innerHTML 前必须经过它 */
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 生成一个 SVG 图标（图标定义在 index.html 的 <symbol> 里） */
  function icon(name, cls) {
    return `<svg class="icon ${cls || ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  /* ------------------------------- Toast ------------------------------- */

  function toast(message, kind, duration) {
    const root = $('#toast-root');
    if (!root) return;
    // 最多同时显示 3 条，旧提示自动让位，避免遮挡页面
    while (root.children.length >= 3) root.firstElementChild.remove();
    const box = document.createElement('div');
    box.className = `toast ${kind || 'info'}`;
    const iconName = kind === 'success' ? 'check-circle' : kind === 'error' ? 'alert-circle' : kind === 'warn' ? 'alert-triangle' : 'info';
    box.innerHTML = `${icon(iconName)}<span>${escapeHtml(message)}</span>`;
    root.appendChild(box);
    requestAnimationFrame(() => box.classList.add('show'));
    const ttl = duration || (kind === 'error' ? 4200 : 2600);
    setTimeout(() => {
      box.classList.remove('show');
      setTimeout(() => box.remove(), 260);
    }, ttl);
  }

  /* ------------------------------- 弹窗 ------------------------------- */

  const modalStack = [];

  /**
   * 打开弹窗。
   * @returns {{el:HTMLElement, body:HTMLElement, footer:HTMLElement, close:Function}}
   */
  function openModal(opts) {
    const options = opts || {};
    const root = $('#modal-root');
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop';
    overlay.innerHTML = `<div class="modal ${options.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${escapeHtml(options.title || '')}</h3>
        <button type="button" class="icon-btn modal-close" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body"></div>
      <div class="modal-foot"></div>
    </div>`;
    const body = overlay.querySelector('.modal-body');
    const footer = overlay.querySelector('.modal-foot');
    if (typeof options.bodyHTML === 'string') body.innerHTML = options.bodyHTML;
    else if (options.body) body.appendChild(options.body);

    const close = () => {
      if (!overlay.parentNode) return;
      overlay.classList.remove('show');
      const idx = modalStack.indexOf(handle);
      if (idx >= 0) modalStack.splice(idx, 1);
      setTimeout(() => overlay.remove(), 180);
      if (typeof options.onClose === 'function') options.onClose();
    };
    const handle = { el: overlay, body, footer, close };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.modal-close').addEventListener('click', close);
    root.appendChild(overlay);
    modalStack.push(handle);
    requestAnimationFrame(() => overlay.classList.add('show'));
    // 焦点放到第一个输入框
    setTimeout(() => {
      const first = body.querySelector('input:not([type=hidden]), textarea, select, button');
      if (first) first.focus();
    }, 120);
    return handle;
  }

  function closeTopModal() {
    const top = modalStack[modalStack.length - 1];
    if (top) top.close();
  }

  /** 确认框，返回 Promise<boolean> */
  function confirmBox(message, opts) {
    return new Promise((resolve) => {
      const options = opts || {};
      const m = openModal({
        title: options.title || '请确认',
        bodyHTML: `<p class="confirm-text">${escapeHtml(message)}</p>`,
        onClose: () => resolve(false)
      });
      m.footer.innerHTML = `<button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn ${options.danger ? 'danger' : 'primary'}" data-act="ok">${escapeHtml(options.okText || '确定')}</button>`;
      m.footer.querySelector('[data-act=cancel]').addEventListener('click', () => {
        m.close();
        resolve(false);
      });
      m.footer.querySelector('[data-act=ok]').addEventListener('click', () => {
        m.close();
        resolve(true);
      });
    });
  }

  /* ---------------------------- Markdown ---------------------------- */

  /**
   * 极简 Markdown 渲染（先转义再处理格式，保证安全）：
   * 支持标题、加粗、行内代码、代码块、无序/有序列表、引用、段落。
   */
  function renderMarkdown(text) {
    let src = escapeHtml(text || '');
    const blocks = [];
    src = src.replace(/```([\s\S]*?)```/g, (m, code) => {
      blocks.push(`<pre><code>${code.trim()}</code></pre>`);
      return `\u0000BLOCK${blocks.length - 1}\u0000`;
    });
    const lines = src.split('\n');
    const out = [];
    let listType = null;
    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (/^\u0000BLOCK\d+\u0000$/.test(line.trim())) {
        closeList();
        out.push(line.trim());
        continue;
      }
      let m;
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
        closeList();
        out.push(`<h${Math.min(6, m[1].length + 2)}>${inlineMd(m[2])}</h${Math.min(6, m[1].length + 2)}>`);
        continue;
      }
      if (/^(?:&gt;|>)\s?/.test(line)) {
        closeList();
        out.push(`<blockquote>${inlineMd(line.replace(/^(?:&gt;|>)\s?/, ''))}</blockquote>`);
        continue;
      }
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
        if (listType !== 'ul') {
          closeList();
          out.push('<ul>');
          listType = 'ul';
        }
        out.push(`<li>${inlineMd(m[1])}</li>`);
        continue;
      }
      if ((m = line.match(/^\s*\d+[.、)]\s+(.*)$/))) {
        if (listType !== 'ol') {
          closeList();
          out.push('<ol>');
          listType = 'ol';
        }
        out.push(`<li>${inlineMd(m[1])}</li>`);
        continue;
      }
      if (!line.trim()) {
        closeList();
        out.push('');
        continue;
      }
      closeList();
      out.push(`<p>${inlineMd(line)}</p>`);
    }
    closeList();
    let html = out.join('\n');
    // 段落美化：连续 <p> 不用额外处理
    html = html.replace(/<p>([^<]*(?:<(?:\/?(?:strong|em|code|span|br))[^>]*>[^<]*)*)<\/p>/g, '<p>$1</p>');
    html = html.replace(/\u0000BLOCK(\d+)\u0000/g, (m, i) => blocks[Number(i)] || '');
    return html;
  }

  function inlineMd(text) {
    return text
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[(\d{1,2})\]/g, '<span class="cite">[$1]</span>');
  }

  /* ---------------------------- 其他工具 ---------------------------- */

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 500);
  }

  function debounce(fn, wait) {
    let timer = null;
    const wrapped = function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
    wrapped.cancel = () => clearTimeout(timer);
    wrapped.flush = function (...args) {
      clearTimeout(timer);
      fn.apply(this, args);
    };
    return wrapped;
  }

  function emptyState(opts) {
    const o = opts || {};
    return `<div class="empty">
      <div class="empty-icon">${icon(o.icon || 'book')}</div>
      <h4>${escapeHtml(o.title || '暂无内容')}</h4>
      <p>${escapeHtml(o.desc || '')}</p>
      ${o.action || ''}
    </div>`;
  }

  function loading(text) {
    return `<div class="loading"><span class="spinner"></span><p>${escapeHtml(text || '处理中…')}</p></div>`;
  }

  function difficultyLabel(level) {
    return { easy: '简单', medium: '中等', hard: '困难' }[level] || '中等';
  }

  function typeLabel(type) {
    return CORE.TYPE_LABEL[type] || '题目';
  }

  function subjectOptions(subjects, selected, includeAll) {
    const list = CORE.uniq((subjects || []).filter(Boolean)).sort((a, b) => a.localeCompare(b, 'zh'));
    const parts = [];
    if (includeAll) parts.push(`<option value="">全部科目</option>`);
    parts.push(`<option value="未分类">未分类</option>`);
    for (const s of list) {
      if (s === '未分类') continue;
      parts.push(`<option value="${escapeHtml(s)}"${s === selected ? ' selected' : ''}>${escapeHtml(s)}</option>`);
    }
    return parts.join('');
  }

  /** 按日期分组（列表展示用） */
  function groupByDate(rows) {
    const map = new Map();
    for (const r of rows) {
      const key = CORE.formatDate(r.created_at);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    }
    return map;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeTopModal();
  });

  window.SNUI = {
    $,
    $$,
    escapeHtml,
    icon,
    toast,
    openModal,
    closeTopModal,
    confirmBox,
    renderMarkdown,
    inlineMd,
    download,
    debounce,
    emptyState,
    loading,
    difficultyLabel,
    typeLabel,
    subjectOptions,
    groupByDate
  };
})();
