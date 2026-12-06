/* =========================================================================
 * app.js —— 应用外壳 + 资料库 / AI 问答 / 笔记 / 统计 / 设置
 * -------------------------------------------------------------------------
 * 页面通过 App.register(name, {title, show}) 注册，导航切换时调用 show()。
 * 其他模块（tools.js / quiz-enhanced.js / study.js）在自身文件里注册页面。
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Store = window.SNStore;
  const AI = window.SNAI;
  const UI = window.SNUI;
  const CFG = window.SN_CONFIG || {};
  const { $, $$, escapeHtml, icon, toast } = UI;

  const pages = {};

  const App = {
    page: 'materials',
    state: {
      materialFilter: { q: '', subject: '', sort: 'new' },
      chatScope: 'all',
      chatSending: false,
      noteId: null,
      notePreview: false,
      noteFlush: null
    },

    /* ------------------------ 注册与初始化 ------------------------ */

    register(name, def) {
      pages[name] = Object.assign({ title: name }, def || {});
    },

    async init() {
      this.bindGlobal();
      this.updateDate();
      const authenticated = await SNAuth.ensure();
      if (!authenticated) {
        SNAuth.showLogin(() => this.start(), SNAuth.connectionError);
        return;
      }
      await this.start();
    },

    async start() {
      try {
        await Store.init();
      } catch (e) {
        console.error(e);
        if (e.status === 401) {
          SNAuth.showLogin(() => this.start(), '登录已过期，请重新登录');
          return;
        }
        SNAuth.showLogin(() => this.start(), '无法连接后端服务：' + e.message);
        return;
      }
      SNAuth.hide();
      this.state.chatScope = Store.settings.lastChatScope || 'all';
      this.refreshStatus();
      this.updateDate();

      const hash = String(location.hash || '').replace(/^#/, '');
      this.go(pages[hash] ? hash : 'materials', { silent: true });

      if (!this._subscribed) {
        this._subscribed = true;
        Store.subscribe((ev) => {
          if (ev.type === 'change' || ev.type === 'refresh') {
            this.refreshBadgesDebounced();
          }
          if (ev.type === 'refresh' || ev.type === 'saved' || ev.type === 'sync-error') {
            this.refreshStatus();
          }
          if (ev.type === 'save-error') {
            if (ev.error && ev.error.status === 401) {
              SNAuth.showLogin(() => this.start(), '登录已过期，请重新登录');
            } else {
              toast('保存到云端失败：' + (ev.error ? ev.error.message : '网络错误'), 'error', 4200);
            }
            this.refreshStatus();
          }
        });
        window.addEventListener('online', () => {
          Store.syncNow().then(() => this.refreshStatus());
        });
      }
      this.refreshBadges();
    },

    bindGlobal() {
      if (this._bound) return;
      this._bound = true;
      $('#main-nav').addEventListener('click', (e) => {
        const btn = e.target.closest('.nav-item');
        if (btn) this.go(btn.dataset.tab);
      });
      window.addEventListener('hashchange', () => {
        const hash = String(location.hash || '').replace(/^#/, '');
        if (pages[hash] && hash !== this.page) this.go(hash, { silent: true });
      });
      ['#btn-settings', '#btn-settings-top'].forEach((sel) => {
        const el = $(sel);
        if (el) el.addEventListener('click', () => this.openSettings());
      });
      ['#btn-sync', '#status-pill'].forEach((sel) => {
        const el = $(sel);
        if (el) el.addEventListener('click', () => this.openSettings('account'));
      });
      $('#btn-refresh-stats').addEventListener('click', () => this.renderStats());
      $('#goto-mistakes').addEventListener('click', () => this.go('mistakes'));
      this.bindMaterials();
      this.bindChat();
      this.bindNotes();
    },

    go(name, opts) {
      if (!pages[name]) name = 'materials';
      this.page = name;
      $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
      $$('.page').forEach((p) => p.classList.toggle('active', p.dataset.page === name));
      $('#topbar-title').textContent = pages[name].title || '';
      document.title = `${pages[name].title || '学习'} · 学习笔记本`;
      if (!opts || !opts.silent) {
        try {
          history.replaceState(null, '', '#' + name);
        } catch (e) {
          /* file:// 下部分浏览器限制，忽略 */
        }
      }
      try {
        pages[name].show();
      } catch (e) {
        console.error(e);
        toast('页面渲染出错：' + e.message, 'error');
      }
      this.refreshBadges();
      window.scrollTo({ top: 0, behavior: 'auto' });
    },

    updateDate() {
      const d = new Date();
      const week = '日一二三四五六'[d.getDay()];
      const el = $('#topbar-date');
      if (el) el.textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${week}`;
    },

    /* --------------------------- 公共数据 --------------------------- */

    subjects() {
      const list = [];
      for (const table of ['materials', 'notes', 'mistake_book', 'confusion_pairs']) {
        for (const row of Store.all(table)) if (row.subject) list.push(row.subject);
      }
      return CORE.uniq(list).filter(Boolean);
    },

    materials() {
      return Store.all('materials').slice().sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );
    },

    getMaterial(id) {
      return Store.get('materials', id);
    },

    /** 把当前范围（全部 / 科目 / 单份资料）切成检索块 */
    materialChunks(scope) {
      const s = scope || 'all';
      let mats = this.materials();
      if (s.startsWith('subject:')) {
        const subject = s.slice('subject:'.length);
        mats = mats.filter((m) => (m.subject || '') === subject);
      } else if (s.startsWith('material:')) {
        const id = s.slice('material:'.length);
        mats = mats.filter((m) => m.id === id);
      }
      const chunks = [];
      const rc = CFG.retrieval || {};
      for (const m of mats) {
        const pieces = CORE.chunkText(m.content || '', {
          size: rc.chunkSize || 480,
          overlap: rc.overlap || 60
        });
        pieces.forEach((text, i) => {
          chunks.push({
            id: `${m.id}#${i}`,
            material_id: m.id,
            title: m.title || '未命名资料',
            subject: m.subject || '',
            chapter: m.chapter || '',
            text
          });
        });
      }
      return chunks;
    },

    scopeLabel(scope) {
      const s = scope || 'all';
      if (s.startsWith('subject:')) return '科目：' + s.slice('subject:'.length);
      if (s.startsWith('material:')) {
        const m = this.getMaterial(s.slice('material:'.length));
        return m ? `《${m.title}》` : '单份资料';
      }
      return `全部资料（${this.materials().length} 份）`;
    },

    /** 记录学习行为（每道题一条，便于统计薄弱点） */
    record(params) {
      const p = params || {};
      return Store.put('study_records', {
        type: p.type || 'quiz',
        knowledge_point: p.knowledge_point || '',
        correct_count: Math.max(0, Number(p.correct) || 0),
        total_count: Math.max(0, Number(p.total == null ? 1 : p.total)),
        question_type: p.question_type || '',
        difficulty: p.difficulty || '',
        ref_id: p.ref_id || ''
      });
    },

    refreshBadges() {
      const pending = Store.all('mistake_book').filter((m) => !m.mastered).length;
      const confusion = Store.all('confusion_pairs').filter((c) => !c.mastered).length;
      const bm = $('#badge-mistakes');
      const bc = $('#badge-confusions');
      if (bm) {
        bm.hidden = pending === 0;
        bm.textContent = pending > 99 ? '99+' : String(pending);
      }
      if (bc) {
        bc.hidden = confusion === 0;
        bc.textContent = confusion > 99 ? '99+' : String(confusion);
      }
    },

    refreshBadgesDebounced: UI.debounce(function () {
      App.refreshBadges();
    }, 200),

    refreshStatus() {
      const st = Store.status();
      const dotClass = st.kind === 'ok' ? 'ok' : st.kind === 'warn' ? 'warn' : 'local';
      for (const sel of ['#btn-sync', '#status-pill']) {
        const el = $(sel);
        if (!el) continue;
        const dot = el.querySelector('.dot');
        if (dot) dot.className = 'dot ' + dotClass;
        const text = el.querySelector(sel === '#btn-sync' ? '.sync-text' : '.status-text');
        if (text) text.textContent = st.text;
      }
    },

    /* ============================ 资料库 ============================ */

    bindMaterials() {
      $('#btn-upload').addEventListener('click', () => $('#file-input').click());
      $('#file-input').addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        this.uploadFiles(files);
      });
      $('#btn-new-text').addEventListener('click', () => this.openMaterialForm(null));
      $('#material-search').addEventListener(
        'input',
        UI.debounce((e) => {
          this.state.materialFilter.q = e.target.value.trim();
          this.renderMaterials();
        }, 180)
      );
      $('#material-subject').addEventListener('change', (e) => {
        this.state.materialFilter.subject = e.target.value;
        this.renderMaterials();
      });
      $('#material-sort').addEventListener('change', (e) => {
        this.state.materialFilter.sort = e.target.value;
        this.renderMaterials();
      });
      $('#material-list').addEventListener('click', (e) => {
        const card = e.target.closest('.material-card');
        if (!card) return;
        const id = card.dataset.id;
        const btn = e.target.closest('[data-act]');
        if (!btn) {
          this.openMaterial(id);
          return;
        }
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'open') this.openMaterial(id);
        else if (act === 'edit') this.openMaterialForm(Store.get('materials', id));
        else if (act === 'del') this.deleteMaterial(id);
        else if (act === 'tools') {
          if (window.SNTools) window.SNTools.focusSource(id);
          this.go('tools');
        }
      });
      $('#subject-chips').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-subject]');
        if (!chip) return;
        this.state.materialFilter.subject = chip.dataset.subject;
        this.renderMaterials();
      });
    },

    renderMaterials() {
      const filter = this.state.materialFilter;
      const subjects = this.subjects();
      const subjectSelect = $('#material-subject');
      subjectSelect.innerHTML = UI.subjectOptions(subjects, filter.subject, true);

      const chips = ['', ...subjects.filter((s) => s !== '未分类'), '未分类'];
      const chipBox = $('#subject-chips');
      if (subjects.length) {
        chipBox.innerHTML = chips
          .map((s) => {
            const label = s === '' ? '全部' : s;
            const active = (filter.subject || '') === s ? ' active' : '';
            return `<button type="button" class="chip${active}" data-subject="${escapeHtml(s)}">${escapeHtml(label)}</button>`;
          })
          .join('');
      } else {
        chipBox.innerHTML = '';
      }

      let rows = this.materials();
      if (filter.subject) rows = rows.filter((m) => (m.subject || '未分类') === filter.subject);
      const kw = filter.q.toLowerCase();
      if (kw) {
        rows = rows.filter((m) =>
          [m.title, m.subject, m.chapter, m.content].some((v) => String(v || '').toLowerCase().includes(kw))
        );
      }
      if (filter.sort === 'old') rows.reverse();
      else if (filter.sort === 'title') rows.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh'));
      else if (filter.sort === 'words') rows.sort((a, b) => (b.word_count || 0) - (a.word_count || 0));

      const list = $('#material-list');
      if (!rows.length) {
        const hasAny = this.materials().length > 0;
        list.innerHTML = `<div class="empty-wrap">${UI.emptyState({
          icon: 'folder',
          title: hasAny ? '没有符合条件的资料' : '资料库还是空的',
          desc: hasAny
            ? '换个关键词或科目试试。'
            : '上传你的 PDF、TXT 或 Markdown 笔记，就可以开始 AI 问答、生成思维导图和自测题了。',
          action: hasAny
            ? '<button type="button" class="btn ghost" id="empty-reset">清除筛选</button>'
            : `<div class="empty-actions">
                <button type="button" class="btn primary" id="empty-upload">上传第一份资料</button>
                <button type="button" class="btn ghost" id="empty-demo">载入示例资料</button>
              </div>`
        })}</div>`;
        const reset = $('#empty-reset');
        if (reset)
          reset.addEventListener('click', () => {
            this.state.materialFilter = { q: '', subject: '', sort: 'new' };
            $('#material-search').value = '';
            this.renderMaterials();
          });
        const up = $('#empty-upload');
        if (up) up.addEventListener('click', () => $('#file-input').click());
        const demo = $('#empty-demo');
        if (demo) demo.addEventListener('click', () => this.loadDemo());
        this.renderStorageBanner();
        return;
      }

      list.innerHTML = rows
        .map((m) => {
          const words = m.word_count || String(m.content || '').replace(/\s/g, '').length;
          const snippet = UI.escapeHtml(
            String(m.content || '')
              .replace(/^#{1,6}\s+/gm, '')
              .replace(/[*_`>#-]/g, '')
              .replace(/\s+/g, ' ')
              .slice(0, 120)
          );
          const kind = (m.kind || 'txt').toLowerCase();
          return `<article class="card material-card" data-id="${m.id}">
            <div class="material-top">
              <span class="badge kind-${escapeHtml(kind)}">${kind === 'pdf' ? 'PDF' : kind === 'md' || kind === 'markdown' ? 'MD' : 'TXT'}</span>
              <span class="muted small">${words.toLocaleString('zh-CN')} 字 · ${CORE.friendlyDate(m.created_at)}</span>
            </div>
            <h3 class="material-title">${escapeHtml(m.title || '未命名资料')}</h3>
            <p class="material-sub">${escapeHtml(m.subject || '未分类')}${m.chapter ? ' · ' + escapeHtml(m.chapter) : ''}</p>
            <p class="material-snippet">${snippet || '（暂无正文）'}</p>
            <div class="material-actions">
              <button type="button" class="mini-btn" data-act="open">${icon('book')}查看</button>
              <button type="button" class="mini-btn" data-act="tools">${icon('tools')}生成工具</button>
              <button type="button" class="icon-btn small" data-act="edit" title="编辑">${icon('edit')}</button>
              <button type="button" class="icon-btn small danger" data-act="del" title="删除">${icon('trash')}</button>
            </div>
          </article>`;
        })
        .join('');
      this.renderStorageBanner();
    },

    renderStorageBanner() {
      const el = $('#storage-banner');
      if (!el) return;
      if (Store.connected) {
        el.hidden = false;
        el.className = 'banner success';
        const db = Store.meta && Store.meta.database === 'postgres' ? 'PostgreSQL 云数据库' : '内存数据库（仅开发）';
        el.innerHTML = `${icon('check-circle')}<div><strong>${db}已连接</strong><span>${escapeHtml(
          Store.apiBase()
        )} · 多端共享同一份数据${Store.lastSyncAt ? ' · 同步于 ' + CORE.friendlyDate(Store.lastSyncAt) : ''}</span></div>`;
        return;
      }
      el.hidden = false;
      el.className = 'banner warn';
      el.innerHTML = `${icon('alert-triangle')}<div><strong>云端连接异常</strong><span>${escapeHtml(
        Store.serverError || '请检查后端服务和网络'
      )}</span></div><button type="button" class="btn ghost sm" id="banner-retry">重试</button>`;
      const btn = $('#banner-retry');
      if (btn)
        btn.addEventListener('click', async () => {
          const r = await Store.syncNow();
          toast(r.ok ? '已重新连接云端' : r.message, r.ok ? 'success' : 'error');
          this.refreshStatus();
          this.renderMaterials();
        });
    },

    openMaterial(id) {
      const m = Store.get('materials', id);
      if (!m) return;
      const body = `<div class="material-view-meta">
        <span class="badge">${escapeHtml(String(m.kind || 'txt').toUpperCase())}</span>
        <span>${escapeHtml(m.subject || '未分类')}${m.chapter ? ' · ' + escapeHtml(m.chapter) : ''}</span>
        <span>${(m.word_count || String(m.content || '').length).toLocaleString('zh-CN')} 字</span>
        <span>${CORE.formatDate(m.created_at)}</span>
      </div>
      <div class="material-view-text">${escapeHtml(m.content || '（暂无正文）')}</div>`;
      const modal = UI.openModal({ title: m.title || '资料', wide: true, bodyHTML: body });
      modal.footer.innerHTML = `
        <button type="button" class="btn ghost" data-act="edit">${icon('edit')}编辑</button>
        <button type="button" class="btn ghost danger-text" data-act="del">${icon('trash')}删除</button>
        <button type="button" class="btn primary" data-act="tools">${icon('tools')}用它生成学习工具</button>`;
      modal.footer.querySelector('[data-act=edit]').addEventListener('click', () => {
        modal.close();
        this.openMaterialForm(m);
      });
      modal.footer.querySelector('[data-act=del]').addEventListener('click', () => {
        modal.close();
        this.deleteMaterial(m.id);
      });
      modal.footer.querySelector('[data-act=tools]').addEventListener('click', () => {
        modal.close();
        if (window.SNTools) window.SNTools.focusSource(m.id);
        this.go('tools');
      });
    },

    openMaterialForm(prefill, opts) {
      const options = opts || {};
      const isNew = !prefill || !prefill.id;
      const m = prefill || { title: '', subject: '未分类', chapter: '', content: '', kind: 'txt' };
      const subjects = this.subjects();
      const datalist = subjects.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('');
      const body = `
        ${options.reason ? `<div class="banner warn compact">${icon('alert-triangle')}<div><span>${escapeHtml(options.reason)}</span></div></div>` : ''}
        <div class="form-grid">
          <label class="field"><span>标题 *</span><input id="mf-title" type="text" value="${escapeHtml(m.title || '')}" placeholder="例如：生物笔记 · 细胞呼吸" /></label>
          <label class="field"><span>科目</span><input id="mf-subject" type="text" list="mf-subjects" value="${escapeHtml(m.subject || '未分类')}" placeholder="生物 / 历史 / 高数…" /></label>
          <label class="field"><span>章节（可选）</span><input id="mf-chapter" type="text" value="${escapeHtml(m.chapter || '')}" placeholder="例如：第三章 细胞代谢" /></label>
        </div>
        <datalist id="mf-subjects">${datalist}</datalist>
        <label class="field"><span>正文 *</span><textarea id="mf-content" rows="14" placeholder="粘贴或输入资料正文，支持 Markdown 标题（## 章节名）">${escapeHtml(
          m.content || ''
        )}</textarea></label>
        <p class="hint">提示：用 <code>## 章节名</code> 分节，生成思维导图、章节总结和按知识点出题时效果更好。</p>`;
      const modal = UI.openModal({
        title: isNew ? '新建资料' : '编辑资料',
        wide: true,
        bodyHTML: body
      });
      modal.footer.innerHTML = `<span class="modal-hint">${isNew ? '保存后即可用于问答与出题' : '修改会同步到所有设备'}</span>
        <button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn primary" data-act="save">${icon('save')}保存</button>`;
      modal.footer.querySelector('[data-act=cancel]').addEventListener('click', () => modal.close());
      modal.footer.querySelector('[data-act=save]').addEventListener('click', () => {
        const title = $('#mf-title').value.trim();
        const content = $('#mf-content').value;
        if (!title) return toast('请填写资料标题', 'warn');
        if (!content.trim()) return toast('请填写资料正文', 'warn');
        Store.put('materials', {
          id: m.id,
          title,
          subject: $('#mf-subject').value.trim() || '未分类',
          chapter: $('#mf-chapter').value.trim(),
          content,
          kind: m.kind || 'txt',
          word_count: content.replace(/\s/g, '').length
        });
        modal.close();
        toast(isNew ? '资料已保存' : '资料已更新', 'success');
        this.renderMaterials();
      });
      setTimeout(() => {
        const input = $('#mf-title');
        if (input) input.focus();
      }, 120);
    },

    deleteMaterial(id) {
      const m = Store.get('materials', id);
      if (!m) return;
      UI.confirmBox(`确定删除《${m.title}》吗？已生成的思维导图、试卷不会一并删除。`, {
        danger: true,
        okText: '删除资料'
      }).then((ok) => {
        if (!ok) return;
        Store.remove('materials', id);
        toast('资料已删除', 'success');
        this.renderMaterials();
      });
    },

    async uploadFiles(files) {
      if (!files || !files.length) return;
      const results = [];
      for (const file of files) {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        const base = file.name.replace(/\.[^.]+$/, '');
        let text = '';
        if (ext === 'pdf') {
          toast(`正在解析 ${file.name}…`, 'info', 2200);
          try {
            text = await this.extractPdfText(file);
          } catch (e) {
            this.openMaterialForm(
              { title: base, subject: '未分类', chapter: '', content: '', kind: 'pdf' },
              { reason: `无法自动读取这份 PDF（${e.message}）。可以把文字复制粘贴到下面，或者换一份可选中文字的 PDF。` }
            );
            continue;
          }
        } else {
          try {
            text = await file.text();
          } catch (e) {
            toast(`读取 ${file.name} 失败：${e.message}`, 'error');
            continue;
          }
        }
        if (!String(text || '').trim()) {
          this.openMaterialForm(
            { title: base, subject: '未分类', chapter: '', content: '', kind: ext },
            { reason: '这个文件没有可读取的文字（可能是扫描件或空文件），可以手动粘贴正文。' }
          );
          continue;
        }
        results.push({
          title: base,
          subject: '未分类',
          chapter: '',
          content: text,
          kind: ext || 'txt',
          word_count: text.replace(/\s/g, '').length
        });
      }
      if (!results.length) return;
      if (results.length === 1) {
        this.openMaterialForm(results[0]);
        return;
      }
      for (const r of results) Store.put('materials', r);
      toast(`已导入 ${results.length} 份资料，可在卡片上编辑科目`, 'success');
      this.renderMaterials();
    },

    /** 用 pdf.js 提取 PDF 文字；优先加载本站 vendor 目录，失败再用 CDN */
    async extractPdfText(file) {
      const base = new URL('./vendor/pdfjs/', document.baseURI).href;
      let pdfjs = null;
      let workerSrc = '';
      try {
        pdfjs = await import(base + 'pdf.min.mjs');
        workerSrc = base + 'pdf.worker.min.mjs';
      } catch (e) {
        // file:// 或未部署 vendor 时退回到 CDN
        pdfjs = await import('https://unpkg.com/pdfjs-dist@4.6.82/build/pdf.min.mjs');
        workerSrc = 'https://unpkg.com/pdfjs-dist@4.6.82/build/pdf.worker.min.mjs';
      }
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
      const data = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data }).promise;
      const parts = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        const pageText = content.items
          .map((item) => (item.str || '') + (item.hasEOL ? '\n' : ''))
          .join(' ')
          .replace(/\s+\n/g, '\n')
          .replace(/\n\s+/g, '\n');
        parts.push(pageText.trim());
      }
      return parts.filter(Boolean).join('\n\n');
    },

    loadDemo() {
      const demo = [
        {
          title: '生物笔记 · 细胞呼吸',
          subject: '生物',
          chapter: '第三章 细胞代谢',
          kind: 'md',
          content: `# 细胞呼吸

细胞呼吸是指有机物在细胞内经过一系列氧化分解，释放能量并生成 ATP 的过程。

## 有氧呼吸

有氧呼吸的主要场所是线粒体。第一阶段在细胞质基质中进行，产生少量 ATP。

第二阶段在线粒体基质中进行，产生二氧化碳和少量 ATP。

第三阶段在线粒体内膜上进行，产生大量 ATP 和水。

## 无氧呼吸

无氧呼吸的场所是细胞质基质。无氧呼吸的产物是乳酸或酒精和二氧化碳。

无氧呼吸释放的能量较少，但能在缺氧条件下为生命活动提供能量。

## 意义

细胞呼吸为生命活动提供能量，是生物体内物质代谢和能量代谢的枢纽。

## 应用

粮食储藏：降低温度、降低氧气浓度可以抑制细胞呼吸，减少有机物消耗。

水果保鲜：适当降低温度并保持一定湿度，可以延长保鲜时间。`
        },
        {
          title: '历史笔记 · 辛亥革命',
          subject: '历史',
          chapter: '近代史',
          kind: 'md',
          content: `# 辛亥革命

辛亥革命是指 1911 年爆发的资产阶级民主革命。它推翻了清王朝的统治，结束了两千多年的君主专制制度。

## 背景

民族危机加深：列强侵略和清政府腐败使社会矛盾激化。

革命力量壮大：资产阶级革命团体和政党相继成立，同盟会提出“驱除鞑虏，恢复中华，创立民国，平均地权”的纲领。

## 过程

1911 年 10 月 10 日，武昌起义爆发，各省纷纷响应。

1912 年 1 月 1 日，中华民国临时政府在南京成立，孙中山就任临时大总统。

1912 年 2 月 12 日，清帝退位，清朝统治结束。

## 意义

辛亥革命推翻了君主专制制度，使民主共和观念深入人心。

辛亥革命没有改变中国半殖民地半封建的社会性质，没有完成反帝反封建的任务。

## 评价

辛亥革命是近代中国比较完全意义上的资产阶级民主革命，为中华民族的进步打开了闸门。`
        }
      ];
      for (const d of demo) {
        Store.put('materials', Object.assign({}, d, {
          word_count: d.content.replace(/\s/g, '').length
        }));
      }
      toast('已载入 2 份示例资料', 'success');
      this.renderMaterials();
    },

    /* ============================ AI 问答 ============================ */

    bindChat() {
      $('#chat-form').addEventListener('submit', (e) => {
        e.preventDefault();
        this.sendChat($('#chat-input').value);
      });
      const input = $('#chat-input');
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          this.sendChat(input.value);
        }
      });
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 160) + 'px';
      });
      $('#chat-scope').addEventListener('change', (e) => {
        this.state.chatScope = e.target.value;
        Store.saveSettings({ lastChatScope: e.target.value });
        this.renderChatEmpty();
      });
      $('#chat-clear').addEventListener('click', async () => {
        const ok = await UI.confirmBox('清空全部问答记录？此操作不可恢复。', { danger: true, okText: '清空' });
        if (!ok) return;
        for (const msg of Store.all('chat_messages')) Store.remove('chat_messages', msg.id);
        toast('已清空对话', 'success');
        this.renderChat();
      });
      $('#chat-log').addEventListener('click', (e) => {
        const item = e.target.closest('[data-material]');
        if (item) this.openMaterial(item.dataset.material);
      });
      $('#chat-empty').addEventListener('click', (e) => {
        const sug = e.target.closest('[data-suggest]');
        if (!sug) return;
        const input = $('#chat-input');
        input.value = sug.dataset.suggest;
        input.dispatchEvent(new Event('input'));
        this.sendChat(sug.dataset.suggest);
      });
    },

    renderChat() {
      const scopeSel = $('#chat-scope');
      const mats = this.materials();
      const subjects = CORE.uniq(mats.map((m) => m.subject).filter(Boolean));
      const current = this.state.chatScope;
      let options = `<option value="all">全部资料（${mats.length} 份）</option>`;
      for (const s of subjects) {
        options += `<option value="subject:${escapeHtml(s)}"${current === 'subject:' + s ? ' selected' : ''}>科目 · ${escapeHtml(s)}</option>`;
      }
      for (const m of mats) {
        options += `<option value="material:${m.id}"${current === 'material:' + m.id ? ' selected' : ''}>《${escapeHtml(m.title)}》</option>`;
      }
      scopeSel.innerHTML = options;
      if (current !== 'all' && !options.includes(`value="${escapeHtml(current)}"`)) {
        this.state.chatScope = 'all';
        scopeSel.value = 'all';
      } else {
        scopeSel.value = this.state.chatScope;
      }

      const aiStatus = AI.status();
      const banner = $('#ai-banner');
      banner.className = 'banner' + (aiStatus.available ? ' success' : '');
      banner.innerHTML = `${icon(aiStatus.available ? 'sparkles' : 'info')}<div><strong>${escapeHtml(
        aiStatus.label
      )}</strong><span>${escapeHtml(aiStatus.hint)}${aiStatus.available ? '' : '。回答会直接摘录资料原文并标注来源。'}</span></div>
        <button type="button" class="btn ghost sm" id="banner-ai-settings">AI 设置</button>`;
      const aiBtn = $('#banner-ai-settings');
      if (aiBtn) aiBtn.addEventListener('click', () => this.openSettings('ai'));

      const messages = Store.all('chat_messages').sort((a, b) =>
        String(a.created_at || '').localeCompare(String(b.created_at || ''))
      );
      const log = $('#chat-log');
      if (!messages.length) {
        log.innerHTML = '';
        this.renderChatEmpty();
        return;
      }
      $('#chat-empty').innerHTML = '';
      log.innerHTML = messages.map((m) => this.chatMessageHTML(m)).join('');
      if (this.state.chatSending) {
        log.insertAdjacentHTML(
          'beforeend',
          `<div class="msg assistant"><div class="msg-avatar">${icon('sparkles')}</div>
            <div class="msg-body"><div class="msg-bubble typing"><span></span><span></span><span></span></div></div></div>`
        );
      }
      this.scrollChat();
    },

    renderChatEmpty() {
      const box = $('#chat-empty');
      if (!box) return;
      const mats = this.materials();
      if (!mats.length) {
        box.innerHTML = UI.emptyState({
          icon: 'chat',
          title: '先上传一点资料吧',
          desc: 'AI 问答需要资料作为依据。上传 PDF / TXT / Markdown 后，再回来提问。',
          action: '<button type="button" class="btn primary" id="chat-goto-upload">去资料库上传</button>'
        });
        const btn = $('#chat-goto-upload');
        if (btn) btn.addEventListener('click', () => this.go('materials'));
        return;
      }
      const first = mats[0];
      const suggestions = [
        `「${first.title}」的核心内容是什么？`,
        '这份资料里有哪些重要概念？',
        '帮我梳理资料中的关键结论'
      ];
      box.innerHTML = `<div class="chat-suggest">
        <p>可以从这些问题开始：</p>
        ${suggestions
          .map((s) => `<button type="button" class="suggest-chip" data-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
          .join('')}
      </div>`;
    },

    chatMessageHTML(m) {
      const isUser = m.role === 'user';
      const sources = Array.isArray(m.sources) ? m.sources : [];
      const srcHtml = sources.length
        ? `<details class="sources"><summary>${icon('book')}来源 · ${sources.length} 条</summary>
            <ol>${sources
              .map(
                (s) => `<li data-material="${escapeHtml(s.id && s.id.includes('#') ? s.id.split('#')[0] : '')}" class="source-item">
                  <strong>${escapeHtml(s.title || '资料')}</strong>
                  <span>${escapeHtml(s.snippet || '')}</span>
                </li>`
              )
              .join('')}</ol></details>`
        : '';
      const content = isUser
        ? escapeHtml(m.content).replace(/\n/g, '<br>')
        : UI.renderMarkdown(m.content || '');
      return `<div class="msg ${isUser ? 'user' : 'assistant'}">
        <div class="msg-avatar">${isUser ? '我' : icon('sparkles')}</div>
        <div class="msg-body">
          <div class="msg-bubble">${content}</div>
          ${srcHtml}
          <div class="msg-meta">${CORE.friendlyDate(m.created_at)}${
            !isUser && m.mode === 'offline' ? ' · 离线检索' : !isUser && m.mode === 'ai' ? ' · AI 回答' : ''
          }</div>
        </div>
      </div>`;
    },

    scrollChat() {
      const log = $('#chat-log');
      if (log) log.scrollTop = log.scrollHeight;
    },

    async sendChat(raw) {
      const question = String(raw || '').trim();
      if (!question) return;
      if (this.state.chatSending) return;
      const chunks = this.materialChunks(this.state.chatScope);
      if (!chunks.length) {
        toast('当前范围没有资料，请先上传或切换范围', 'warn');
        return;
      }
      const input = $('#chat-input');
      input.value = '';
      input.style.height = 'auto';
      Store.put('chat_messages', {
        role: 'user',
        content: question,
        scope: this.state.chatScope,
        sources: []
      });
      this.state.chatSending = true;
      this.renderChat();
      try {
        const res = await AI.answer({
          question,
          chunks,
          scopeLabel: this.scopeLabel(this.state.chatScope)
        });
        Store.put('chat_messages', {
          role: 'assistant',
          content: res.text,
          sources: res.sources || [],
          mode: res.mode,
          scope: this.state.chatScope
        });
        if (res.warning) toast(res.warning, 'warn', 4200);
      } catch (e) {
        Store.put('chat_messages', {
          role: 'assistant',
          content: `抱歉，回答时出错了：${e.message}`,
          sources: [],
          mode: 'error',
          scope: this.state.chatScope
        });
        toast(e.message, 'error');
      } finally {
        this.state.chatSending = false;
        this.renderChat();
      }
    },

    /* ============================ 我的笔记 ============================ */

    bindNotes() {
      $('#btn-new-note').addEventListener('click', () => this.newNote());
      $('#note-list').addEventListener('click', (e) => {
        const item = e.target.closest('[data-note]');
        if (!item) return;
        this.openNote(item.dataset.note);
      });
      $('#note-search').addEventListener(
        'input',
        UI.debounce(() => this.renderNoteList(), 150)
      );
      $('#note-editor').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        if (btn.dataset.act === 'new') this.newNote();
        else if (btn.dataset.act === 'del') this.deleteNote();
        else if (btn.dataset.act === 'preview') this.toggleNotePreview();
      });
    },

    renderNotes() {
      const notes = Store.all('notes');
      if (!this.state.noteId || !Store.get('notes', this.state.noteId)) {
        const first = notes.slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0];
        this.state.noteId = first ? first.id : null;
      }
      this.renderNoteList();
      this.renderNoteEditor();
    },

    renderNoteList() {
      const kw = ($('#note-search') ? $('#note-search').value : '').trim().toLowerCase();
      let notes = Store.all('notes').slice();
      if (kw) {
        notes = notes.filter((n) =>
          [n.title, n.content, n.subject, n.chapter].some((v) => String(v || '').toLowerCase().includes(kw))
        );
      }
      notes.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
      const box = $('#note-list');
      if (!notes.length) {
        box.innerHTML = `<div class="note-empty">${UI.emptyState({
          icon: 'note',
          title: kw ? '没有匹配的笔记' : '还没有笔记',
          desc: kw ? '换个关键词试试。' : '点右上角“新建笔记”开始记录。'
        })}</div>`;
        return;
      }
      box.innerHTML = notes
        .map((n) => {
          const text = String(n.content || '').replace(/[#*`>\s]+/g, ' ').trim();
          return `<button type="button" class="note-item${n.id === this.state.noteId ? ' active' : ''}" data-note="${n.id}">
            <div class="note-item-top"><strong>${escapeHtml(n.title || '未命名笔记')}</strong><span>${CORE.friendlyDate(n.updated_at)}</span></div>
            <p>${escapeHtml(text.slice(0, 60) || '（空白笔记）')}</p>
            ${n.subject ? `<span class="badge subtle">${escapeHtml(n.subject)}</span>` : ''}
          </button>`;
        })
        .join('');
    },

    renderNoteEditor() {
      const box = $('#note-editor');
      const note = this.state.noteId ? Store.get('notes', this.state.noteId) : null;
      if (!note) {
        box.innerHTML = UI.emptyState({
          icon: 'note',
          title: '选择或新建一篇笔记',
          desc: '支持 Markdown，自动保存。',
          action: '<button type="button" class="btn primary" data-act="new">新建笔记</button>'
        });
        return;
      }
      const preview = this.state.notePreview;
      const datalist = this.subjects().map((s) => `<option value="${escapeHtml(s)}"></option>`).join('');
      box.innerHTML = `<div class="note-editor-head">
          <input id="note-title" class="note-title-input" type="text" value="${escapeHtml(note.title || '')}" placeholder="笔记标题" />
          <div class="note-head-actions">
            <button type="button" class="btn ghost sm" data-act="preview">${preview ? '继续编辑' : '预览'}</button>
            <button type="button" class="icon-btn danger small" data-act="del" title="删除笔记">${icon('trash')}</button>
          </div>
        </div>
        <div class="note-meta-row">
          <label class="inline-field">科目 <input id="note-subject" type="text" list="note-subjects" value="${escapeHtml(note.subject || '')}" placeholder="未分类" /></label>
          <label class="inline-field">章节 <input id="note-chapter" type="text" value="${escapeHtml(note.chapter || '')}" placeholder="可选" /></label>
          <span class="save-status" id="note-status">已保存 · ${CORE.formatDateTime(note.updated_at)}</span>
        </div>
        <datalist id="note-subjects">${datalist}</datalist>
        ${
          preview
            ? `<div class="note-preview markdown-body">${UI.renderMarkdown(note.content || '')}</div>`
            : `<textarea id="note-content" class="note-content" placeholder="开始记录…支持 Markdown（# 标题、**加粗**、- 列表）">${escapeHtml(
                note.content || ''
              )}</textarea>`
        }
        <div class="note-foot"><span id="note-count">${String(note.content || '').length} 字</span><span>自动保存</span></div>`;
      if (!preview) {
        const content = $('#note-content');
        const title = $('#note-title');
        const subject = $('#note-subject');
        const chapter = $('#note-chapter');
        const status = $('#note-status');
        const count = $('#note-count');
        const save = UI.debounce(() => {
          const cur = Store.get('notes', note.id);
          if (!cur) return;
          Store.put('notes', {
            id: note.id,
            title: title.value.trim() || '未命名笔记',
            subject: subject.value.trim(),
            chapter: chapter.value.trim(),
            content: content.value
          });
          status.textContent = `已保存 · ${CORE.formatDateTime(new Date())}`;
          this.renderNoteList();
        }, 700);
        this.state.noteFlush = () => save.flush();
        const onChange = () => {
          status.textContent = '正在保存…';
          count.textContent = `${content.value.length} 字`;
          save();
        };
        [title, subject, chapter, content].forEach((el) => el.addEventListener('input', onChange));
      } else {
        this.state.noteFlush = null;
      }
      if (!preview) {
        const title = $('#note-title');
        if (title && !title.value) setTimeout(() => title.focus(), 80);
      }
    },

    flushNote() {
      if (typeof this.state.noteFlush === 'function') {
        try {
          this.state.noteFlush();
        } catch (e) {
          /* ignore */
        }
        this.state.noteFlush = null;
      }
    },

    openNote(id) {
      if (id === this.state.noteId) return;
      this.flushNote();
      this.state.noteId = id;
      this.state.notePreview = false;
      this.renderNoteList();
      this.renderNoteEditor();
    },

    newNote() {
      this.flushNote();
      const note = Store.put('notes', {
        title: '未命名笔记',
        subject: '',
        chapter: '',
        content: ''
      });
      this.state.noteId = note.id;
      this.state.notePreview = false;
      this.renderNotes();
      setTimeout(() => {
        const t = $('#note-title');
        if (t) {
          t.focus();
          t.select();
        }
      }, 80);
    },

    async deleteNote() {
      this.flushNote();
      const note = Store.get('notes', this.state.noteId);
      if (!note) return;
      const ok = await UI.confirmBox(`删除笔记《${note.title || '未命名笔记'}》？`, {
        danger: true,
        okText: '删除'
      });
      if (!ok) return;
      Store.remove('notes', note.id);
      this.state.noteId = null;
      this.renderNotes();
      toast('笔记已删除', 'success');
    },

    toggleNotePreview() {
      this.flushNote();
      this.state.notePreview = !this.state.notePreview;
      this.renderNoteEditor();
    },

    /* ============================ 学习统计 ============================ */

    renderStats() {
      const stats = CORE.computeStats({
        materials: Store.all('materials'),
        notes: Store.all('notes'),
        mistakes: Store.all('mistake_book'),
        confusions: Store.all('confusion_pairs'),
        records: Store.all('study_records'),
        learningItems: Store.all('learning_items')
      });
      const kpis = [
        { label: '资料', value: stats.materials, icon: 'book', sub: `${stats.notes} 篇笔记` },
        {
          label: '错题待复习',
          value: stats.mistakes.pending,
          icon: 'alert',
          sub: `已掌握 ${stats.mistakes.mastered} / ${stats.mistakes.total}`,
          tab: 'mistakes'
        },
        {
          label: '平均正确率',
          value: stats.quiz.answered ? stats.quiz.accuracy + '%' : '—',
          icon: 'target',
          sub: `累计 ${stats.quiz.answered} 题`
        },
        {
          label: '连续学习',
          value: stats.streak + ' 天',
          icon: 'clock',
          sub: `今日 ${stats.today.count} 题`
        },
        {
          label: '易混淆待区分',
          value: stats.confusions.pending,
          icon: 'layers',
          sub: `已分清 ${stats.confusions.mastered} / ${stats.confusions.total}`,
          tab: 'confusions'
        }
      ];
      $('#stats-kpis').innerHTML = kpis
        .map(
          (k) => `<button type="button" class="kpi-card card${k.tab ? ' clickable' : ''}" ${k.tab ? `data-tab="${k.tab}"` : ''}>
            <span class="kpi-icon">${icon(k.icon)}</span>
            <span class="kpi-value">${escapeHtml(String(k.value))}</span>
            <span class="kpi-label">${escapeHtml(k.label)}</span>
            <span class="kpi-sub">${escapeHtml(k.sub)}</span>
          </button>`
        )
        .join('');
      $$('#stats-kpis .kpi-card[data-tab]').forEach((el) =>
        el.addEventListener('click', () => this.go(el.dataset.tab))
      );

      // 近 7 天柱状图（用像素高度，避免不同浏览器对百分比高度的解析差异）
      const max = Math.max(1, ...stats.week.map((d) => d.count));
      const totalWeek = stats.week.reduce((s, d) => s + d.count, 0);
      const vw = window.innerWidth || 1200;
      const maxBarPx = vw <= 560 ? 72 : vw <= 900 ? 84 : 106;
      $('#week-total').textContent = `共 ${totalWeek} 题`;
      const chartHint = totalWeek
        ? ''
        : `<div class="week-empty-hint">${icon('chart')}<span>近 7 天还没有答题记录，做一套自测后这里会出现柱状图</span></div>`;
      $('#week-chart').innerHTML =
        chartHint +
        stats.week
          .map((d) => {
            const h = d.count ? Math.max(8, Math.round((d.count / max) * maxBarPx)) : 3;
            const acc = d.total ? Math.round((d.correct / d.total) * 100) + '%' : '';
            return `<div class="week-col" title="${d.date}：${d.count} 题${acc ? '，正确率 ' + acc : ''}">
            <span class="week-count">${d.count || ''}</span>
            <div class="week-bar-wrap"><div class="week-bar${d.count ? '' : ' is-empty'}" style="height:${h}px"></div></div>
            <span class="week-label">${d.label}</span>
            <span class="week-week">周${d.weekday}</span>
          </div>`;
          })
          .join('');

      // 错题掌握环形图
      const totalMistakes = stats.mistakes.total;
      const pct = totalMistakes ? Math.round((stats.mistakes.mastered / totalMistakes) * 100) : 0;
      $('#mastery-caption').textContent = totalMistakes ? `${stats.mistakes.mastered} / ${totalMistakes} 已掌握` : '';
      if (!totalMistakes) {
        $('#mastery-donut').innerHTML = UI.emptyState({
          icon: 'alert',
          title: '还没有错题',
          desc: '自测答错或手动录入后，这里会显示掌握进度。'
        });
      } else {
        $('#mastery-donut').innerHTML = `<div class="donut" style="--pct:${pct}">
            <div class="donut-center"><strong>${pct}%</strong><span>已掌握</span></div>
          </div>
          <div class="donut-legend">
            <div><span class="dot ok"></span>已掌握 ${stats.mistakes.mastered}</div>
            <div><span class="dot warn"></span>待复习 ${stats.mistakes.pending}</div>
            <div><span class="dot due"></span>今日到期 ${stats.mistakes.due}</div>
          </div>`;
      }

      // 薄弱知识点
      if (!stats.weakPoints.length) {
        $('#weak-points').innerHTML = `<p class="muted empty-line">做几道自测题后，这里会按知识点统计正确率和错题数量。</p>`;
      } else {
        $('#weak-points').innerHTML = stats.weakPoints
          .map((p) => {
            const acc = p.accuracy == null ? 0 : p.accuracy;
            return `<button type="button" class="weak-row" data-kp="${escapeHtml(p.name)}">
              <span class="weak-name">${escapeHtml(p.name)}</span>
              <span class="weak-bar"><i style="width:${Math.max(3, acc)}%"></i></span>
              <span class="weak-meta">${p.accuracy == null ? '—' : acc + '%'}${p.mistakes ? ` · 错题 ${p.mistakes}` : ''}</span>
            </button>`;
          })
          .join('');
        $$('#weak-points .weak-row').forEach((el) =>
          el.addEventListener('click', () => {
            if (window.SNStudy) window.SNStudy.focusKnowledgePoint(el.dataset.kp);
            this.go('mistakes');
          })
        );
      }

      // 各题型正确率
      if (!stats.typeStats.length) {
        $('#type-stats').innerHTML = `<p class="muted empty-line">还没有答题记录。</p>`;
      } else {
        $('#type-stats').innerHTML = stats.typeStats
          .map(
            (t) => `<div class="type-row">
              <span>${escapeHtml(t.label)}</span>
              <span class="type-bar"><i style="width:${Math.max(3, t.accuracy)}%"></i></span>
              <span class="muted small">${t.accuracy}% · ${t.total} 题</span>
            </div>`
          )
          .join('');
      }

      // 待复习错题
      const due = CORE.sortForReview(Store.all('mistake_book')).slice(0, 4);
      if (!due.length) {
        $('#due-mistakes').innerHTML = `<p class="muted empty-line">暂无错题，继续保持。</p>`;
      } else {
        $('#due-mistakes').innerHTML = due
          .map(
            (m) => `<div class="due-item">
              <span class="badge subtle">${escapeHtml(m.subject || '未分类')}</span>
              <p>${escapeHtml(CORE.truncate(m.question, 46))}</p>
            </div>`
          )
          .join('');
      }
    },

    /* ============================== 设置 ============================== */

    openSettings(section) {
      const s = Store.settings;
      const meta = Store.meta || {};
      const dbLabel = meta.database === 'postgres' ? 'PostgreSQL 云数据库' : '内存数据库（开发）';
      const body = `
        <div class="settings-section" id="settings-account">
          <h4>${icon('refresh')}账号与云端数据库</h4>
          <div class="account-row">
            <div>
              <strong>已登录</strong>
              <span class="muted small">${escapeHtml(dbLabel)} · ${escapeHtml(Store.apiBase())}</span>
            </div>
            <span class="status-tag mastered">在线</span>
          </div>
          <div class="setting-actions">
            <button type="button" class="btn ghost sm" id="st-sync">${icon('refresh')}立即同步</button>
            <button type="button" class="btn ghost sm" id="st-logout">${icon('x')}退出登录</button>
            <span class="setting-result" id="st-sync-result"></span>
          </div>
          <p class="hint">登录状态由服务器签发的 JWT 维持，有效期 7 天。换设备后输入同一个访问密码即可看到全部数据。</p>
        </div>

        <div class="settings-section" id="settings-ai">
          <h4>${icon('sparkles')}AI 设置</h4>
          <div class="form-grid">
            <label class="field"><span>接口地址（OpenAI 兼容）</span>
              <input id="st-ai-base" type="text" value="${escapeHtml(s.aiBaseUrl || '')}" placeholder="https://api.deepseek.com/v1" />
            </label>
            <label class="field"><span>API Key</span>
              <input id="st-ai-key" type="password" value="${escapeHtml(s.aiKey || '')}" placeholder="sk-…（只保存在当前浏览器）" autocomplete="off" />
            </label>
            <label class="field"><span>模型</span>
              <input id="st-ai-model" type="text" value="${escapeHtml(s.aiModel || '')}" placeholder="deepseek-chat" />
            </label>
            <label class="field"><span>温度（0–1）</span>
              <input id="st-ai-temp" type="number" min="0" max="1" step="0.1" value="${Number(s.aiTemperature) || 0.3}" />
            </label>
          </div>
          <label class="check-inline"><input type="checkbox" id="st-ai-server"${s.aiUseServer ? ' checked' : ''} /> 使用服务器内置 AI（${
            meta.ai ? '已配置 ' + escapeHtml(meta.aiModel || '模型') : '服务器未配置 AI_API_KEY'
          }）</label>
          <div class="setting-actions">
            <button type="button" class="btn ghost sm" id="st-test-ai">${icon('sparkles')}测试 AI</button>
            <span class="setting-result" id="st-ai-result"></span>
          </div>
          <p class="hint">不填也能用：问答会自动改成“资料原文摘录”，出题用本地算法。生产环境建议把 Key 放在服务器 <code>AI_API_KEY</code>，浏览器不保存密钥。</p>
        </div>

        <div class="settings-section">
          <h4>${icon('save')}数据管理</h4>
          <div class="setting-actions wrap">
            <button type="button" class="btn ghost sm" id="st-export">${icon('download')}导出全部数据</button>
            <button type="button" class="btn ghost sm" id="st-import">${icon('upload')}导入备份</button>
            <button type="button" class="btn ghost sm danger-text" id="st-clear">${icon('trash')}清空云端数据</button>
          </div>
          <p class="hint">导出文件包含全部资料、笔记、错题和学习记录。导入会覆盖云端数据库，清空后无法恢复，建议先导出。</p>
        </div>

        <div class="settings-section about">
          <h4>关于</h4>
          <p>学习笔记本 v${escapeHtml((CFG && CFG.version) || '2.0.0')} · 线上平台模式 · Express + Sequelize + PostgreSQL</p>
          <p class="hint">API：${escapeHtml(Store.apiBase())} · 数据库：${escapeHtml(dbLabel)} · 版本：${escapeHtml(
        meta.version || (CFG && CFG.version) || '2.0.0'
      )}</p>
        </div>`;
      const modal = UI.openModal({ title: '设置', wide: true, bodyHTML: body });
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-act="close">关闭</button>
        <button type="button" class="btn primary" data-act="save">${icon('save')}保存 AI 设置</button>`;

      const applyInputs = () => {
        const patch = {
          aiBaseUrl: $('#st-ai-base').value.trim(),
          aiKey: $('#st-ai-key').value.trim(),
          aiModel: $('#st-ai-model').value.trim() || 'deepseek-chat',
          aiTemperature: Math.max(0, Math.min(1, Number($('#st-ai-temp').value) || 0.3)),
          aiUseServer: $('#st-ai-server').checked
        };
        Store.saveSettings(patch);
        return patch;
      };

      modal.footer.querySelector('[data-act=close]').addEventListener('click', () => modal.close());
      modal.footer.querySelector('[data-act=save]').addEventListener('click', () => {
        applyInputs();
        modal.close();
        toast('AI 设置已保存', 'success');
        this.renderChat();
      });

      $('#st-sync').addEventListener('click', async () => {
        const result = $('#st-sync-result');
        result.textContent = '同步中…';
        const r = await Store.syncNow();
        result.textContent = r.ok ? '已同步云端数据' : r.message;
        result.className = 'setting-result ' + (r.ok ? 'ok' : 'error');
        if (r.ok) {
          this.renderMaterials();
          this.renderStats();
          this.refreshStatus();
        }
      });

      $('#st-logout').addEventListener('click', async () => {
        const ok = await UI.confirmBox('退出登录后需要重新输入访问密码。', { okText: '退出登录' });
        if (ok) SNAuth.logout();
      });

      $('#st-test-ai').addEventListener('click', async () => {
        applyInputs();
        const result = $('#st-ai-result');
        result.textContent = '调用中…';
        result.className = 'setting-result';
        try {
          const text = await AI.test();
          result.textContent = 'AI 正常：' + CORE.truncate(text, 20);
          result.className = 'setting-result ok';
        } catch (e) {
          result.textContent = '失败：' + e.message;
          result.className = 'setting-result error';
        }
      });

      $('#st-export').addEventListener('click', async () => {
        try {
          const payload = await SNApi.exportAll();
          UI.download(
            `学习笔记本备份-${CORE.formatDate(new Date())}.json`,
            JSON.stringify(payload, null, 2),
            'application/json'
          );
          toast('已从云端导出备份', 'success');
        } catch (e) {
          toast('导出失败：' + e.message, 'error');
        }
      });

      $('#st-import').addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.addEventListener('change', async () => {
          const file = input.files && input.files[0];
          if (!file) return;
          try {
            const text = await file.text();
            const payload = JSON.parse(text);
            const ok = await UI.confirmBox('导入会覆盖云端数据库里的全部数据，确定继续？', {
              danger: true,
              okText: '覆盖云端数据'
            });
            if (!ok) return;
            await Store.importAll(payload);
            toast('导入完成', 'success');
            setTimeout(() => location.reload(), 600);
          } catch (e) {
            toast('导入失败：' + e.message, 'error');
          }
        });
        input.click();
      });

      $('#st-clear').addEventListener('click', async () => {
        const ok = await UI.confirmBox('清空云端全部资料、笔记、错题和学习记录？建议先导出备份。', {
          danger: true,
          okText: '确认清空云端'
        });
        if (!ok) return;
        try {
          await Store.clearAll();
          toast('云端数据已清空', 'success');
          setTimeout(() => location.reload(), 600);
        } catch (e) {
          toast('清空失败：' + e.message, 'error');
        }
      });

      if (section && $('#settings-' + section)) {
        setTimeout(() => {
          const el = $('#settings-' + section);
          if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }, 100);
      }
    }
  };

  /* ---------------------------- 页面注册 ---------------------------- */

  App.register('materials', {
    title: '资料库',
    show() {
      App.renderMaterials();
    }
  });
  App.register('chat', {
    title: 'AI 问答',
    show() {
      App.renderChat();
    }
  });
  App.register('notes', {
    title: '我的笔记',
    show() {
      App.renderNotes();
    }
  });
  App.register('stats', {
    title: '学习统计',
    show() {
      App.renderStats();
    }
  });

  window.SNApp = App;

  document.addEventListener('DOMContentLoaded', () => {
    App.init();
  });
})();
