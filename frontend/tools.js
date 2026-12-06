/* =========================================================================
 * tools.js —— 学习工具页
 * -------------------------------------------------------------------------
 * 思维导图 / 背诵抽认卡 / 章节总结 / 已保存内容，自测题委托给 quiz-enhanced.js。
 * 所有生成结果都可以保存到 learning_items，之后反复查看或重做。
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Store = window.SNStore;
  const UI = window.SNUI;
  const App = window.SNApp;
  const { $, $$, escapeHtml, icon, toast } = UI;

  const TABS = [
    { key: 'mindmap', label: '思维导图', icon: 'map' },
    { key: 'flashcards', label: '背诵抽认卡', icon: 'cards' },
    { key: 'quiz', label: '自测题', icon: 'list' },
    { key: 'summary', label: '章节总结', icon: 'note' },
    { key: 'saved', label: '已保存', icon: 'folder' }
  ];

  const Tools = {
    tool: 'mindmap',
    sourceId: '',
    kp: '',
    rendered: false,
    mindmap: null,
    mindmapTitle: '',
    cards: null,
    cardIndex: 0,
    cardFlipped: false,
    cardStats: { known: 0, fuzzy: 0, unknown: 0 },
    summary: null,
    savedFilter: 'all',
    pendingQuiz: null,

    init() {
      $('#tool-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tool]');
        if (!btn) return;
        this.setTool(btn.dataset.tool);
      });
      $('#tool-source').addEventListener('change', (e) => {
        this.sourceId = e.target.value;
        this.kp = '';
        this.pendingQuiz = null;
        this.mindmap = null;
        this.cards = null;
        this.summary = null;
        this.syncKp();
        if (this.tool !== 'quiz') this.renderBody();
        this.updateSourceBar();
      });
      $('#tool-kp').addEventListener('change', (e) => {
        this.kp = e.target.value;
        this.mindmap = null;
        this.cards = null;
        this.summary = null;
        if (this.tool !== 'quiz') this.renderBody();
      });
      $('#tool-body').addEventListener('click', (e) => this.onBodyClick(e));
      $('#tool-body').addEventListener('submit', (e) => {
        if (e.target.id === 'quiz-form') e.preventDefault();
      });
    },

    /* ---------------------------- 页面框架 ---------------------------- */

    show() {
      this.syncSources();
      if (!this.rendered) this.render();
      else this.updateSourceBar();
      if (this.tool === 'saved') this.renderSaved();
    },

    setTool(key) {
      if (!TABS.some((t) => t.key === key)) return;
      this.tool = key;
      this.pendingQuiz = key === 'quiz' ? this.pendingQuiz : null;
      this.render();
    },

    render() {
      this.rendered = true;
      $$('#tool-tabs .seg-item').forEach((b) => b.classList.toggle('active', b.dataset.tool === this.tool));
      $('#source-bar').hidden = this.tool === 'saved';
      this.renderBody();
      this.updateSourceBar();
    },

    syncSources() {
      const mats = App.materials();
      if (!mats.some((m) => m.id === this.sourceId)) {
        this.sourceId = mats.length ? mats[0].id : '';
      }
      const sel = $('#tool-source');
      sel.innerHTML = mats.length
        ? mats
            .map(
              (m) =>
                `<option value="${m.id}"${m.id === this.sourceId ? ' selected' : ''}>《${escapeHtml(
                  m.title
                )}》${m.subject ? ' · ' + escapeHtml(m.subject) : ''}</option>`
            )
            .join('')
        : '<option value="">（暂无资料）</option>';
      this.syncKp();
    },

    syncKp() {
      const sel = $('#tool-kp');
      const m = this.material();
      if (!m) {
        sel.innerHTML = '<option value="">全部章节</option>';
        this.kp = '';
        return;
      }
      const headings = CORE.uniq(
        CORE.splitSections(m.content || '')
          .map((s) => s.heading)
          .filter(Boolean)
      );
      if (!headings.includes(this.kp)) this.kp = '';
      sel.innerHTML =
        '<option value="">全部章节</option>' +
        headings.map((h) => `<option value="${escapeHtml(h)}"${h === this.kp ? ' selected' : ''}>${escapeHtml(h)}</option>`).join('');
    },

    updateSourceBar() {
      const m = this.material();
      const meta = $('#tool-meta');
      if (!meta) return;
      if (!m) {
        meta.innerHTML = `<span class="muted">还没有资料，先去资料库上传</span>`;
        return;
      }
      const words = m.word_count || String(m.content || '').replace(/\s/g, '').length;
      meta.innerHTML = `<span class="badge">${escapeHtml(m.subject || '未分类')}</span>
        <span class="muted small">${words.toLocaleString('zh-CN')} 字${m.chapter ? ' · ' + escapeHtml(m.chapter) : ''}</span>`;
    },

    material() {
      return this.sourceId ? Store.get('materials', this.sourceId) : null;
    },

    text() {
      const m = this.material();
      if (!m) return '';
      return CORE.filterByKnowledgePoints(m.content || '', this.kp ? [this.kp] : []);
    },

    focusSource(id) {
      if (!Store.get('materials', id)) return;
      this.sourceId = id;
      this.kp = '';
      this.rendered = false;
      this.mindmap = null;
      this.cards = null;
      this.summary = null;
      if (this.tool === 'saved') this.tool = 'mindmap';
    },

    /* ------------------------------ 渲染 ------------------------------ */

    renderBody() {
      const box = $('#tool-body');
      if (this.tool === 'saved') {
        this.renderSaved();
        return;
      }
      if (!this.material()) {
        box.innerHTML = `<div class="card">${UI.emptyState({
          icon: 'folder',
          title: '先选择一份资料',
          desc: '学习工具都基于资料生成。上传 PDF / TXT / Markdown 后，就能一键生成导图、抽认卡和试卷。',
          action: '<button type="button" class="btn primary" data-act="goto-materials">去资料库上传</button>'
        })}</div>`;
        return;
      }
      if (this.tool === 'mindmap') this.renderMindmapPanel();
      else if (this.tool === 'flashcards') this.renderFlashcardsPanel();
      else if (this.tool === 'summary') this.renderSummaryPanel();
      else if (this.tool === 'quiz') this.renderQuizPanel();
    },

    renderMindmapPanel() {
      const m = this.material();
      const box = $('#tool-body');
      box.innerHTML = `<div class="card tool-panel">
        <div class="panel-head">
          <div><h3>思维导图</h3><p>按资料标题层级自动梳理，可折叠查看，适合先搭框架再背诵。</p></div>
          <div class="panel-actions">
            <button type="button" class="btn primary sm" data-act="gen-mindmap">${icon('sparkles')}生成导图</button>
            <button type="button" class="btn ghost sm" data-act="save-mindmap"${this.mindmap ? '' : ' disabled'}>${icon('save')}保存</button>
            <button type="button" class="btn ghost sm" data-act="export-mindmap"${this.mindmap ? '' : ' disabled'}>${icon('download')}导出 MD</button>
          </div>
        </div>
        <div id="mindmap-output">${
          this.mindmap
            ? this.mindmapHTML(this.mindmap)
            : UI.emptyState({
                icon: 'map',
                title: '还没有生成导图',
                desc: `点击“生成导图”，会从《${m.title}》的标题和关键句中自动提炼结构。`
              })
        }</div>
      </div>`;
    },

    mindmapHTML(tree) {
      const walk = (node) => {
        const children = node.children || [];
        const detail = node.detail
          ? `<span class="mm-detail">${escapeHtml(node.detail)}</span>`
          : '';
        const kindClass = node.kind ? ` mm-${node.kind}` : '';
        if (!children.length) {
          return `<li class="mm-leaf${kindClass}"><span class="mm-dot"></span><span class="mm-content"><span class="mm-text">${escapeHtml(
            node.title
          )}</span>${detail}</span></li>`;
        }
        return `<li class="mm-branch${kindClass}"><details open><summary><span class="mm-text">${escapeHtml(
          node.title
        )}</span><span class="mm-count">${children.length}</span></summary><ul>${children
          .map((c) => walk(c))
          .join('')}</ul></details></li>`;
      };
      return `<div class="mindmap">
        <div class="mm-root">${icon('map')}<strong>${escapeHtml(tree.title || '学习资料')}</strong></div>
        <ul class="mm-list">${(tree.children || []).map((c) => walk(c)).join('')}</ul>
      </div>
      <div class="mm-tools"><button type="button" class="link-btn" data-act="mm-expand">全部展开</button>
      <button type="button" class="link-btn" data-act="mm-collapse">全部折叠</button>
      <span class="muted small">共 ${this.countNodes(tree)} 个节点</span></div>`;
    },

    countNodes(tree) {
      let n = 1;
      const walk = (node) => {
        for (const c of node.children || []) {
          n++;
          walk(c);
        }
      };
      walk(tree);
      return n;
    },

    treeToMarkdown(tree) {
      const lines = [`# ${tree.title || '思维导图'}`, ''];
      const walk = (node, depth) => {
        lines.push(`${'  '.repeat(depth)}- ${node.title}${node.detail ? `：${node.detail}` : ''}`);
        for (const c of node.children || []) walk(c, depth + 1);
      };
      for (const c of tree.children || []) walk(c, 0);
      return lines.join('\n') + '\n';
    },

    generateMindmap() {
      const text = this.text();
      const m = this.material();
      if (!text.trim()) return toast('这份资料没有可用的正文', 'warn');
      const tree = CORE.buildMindMap({ text, title: m.title || '学习资料' });
      if (!tree.children.length) {
        toast('资料内容太少，暂时无法提炼结构', 'warn');
        return;
      }
      this.mindmap = tree;
      this.mindmapTitle = `${m.title || '资料'} · 思维导图`;
      this.renderMindmapPanel();
      toast('导图已生成', 'success');
    },

    saveMindmap() {
      if (!this.mindmap) return;
      const m = this.material();
      Store.put('learning_items', {
        kind: 'mindmap',
        title: this.mindmapTitle || `${m ? m.title : '资料'} · 思维导图`,
        subject: m ? m.subject : '',
        material_id: m ? m.id : '',
        knowledge_point: this.kp,
        payload: { tree: this.mindmap }
      });
      toast('已保存到「已保存的学习内容」', 'success');
    },

    exportMindmap() {
      if (!this.mindmap) return;
      UI.download(`${(this.mindmap.title || '思维导图').replace(/[\\/:*?"<>|]/g, '_')}.md`, this.treeToMarkdown(this.mindmap));
      toast('已导出 Markdown', 'success');
    },

    /* ---------------------------- 抽认卡 ---------------------------- */

    renderFlashcardsPanel() {
      const m = this.material();
      const box = $('#tool-body');
      const cards = this.cards;
      let stage = '';
      if (!cards) {
        stage = UI.emptyState({
          icon: 'cards',
          title: '把定义变成抽认卡',
          desc: `从《${m.title}》中提取术语与定义，正面回忆、背面核对，适合碎片时间背诵。`,
          action: `<div class="inline-actions">
            <select id="card-count" class="select sm">
              <option value="10">10 张</option><option value="20" selected>20 张</option><option value="30">30 张</option>
            </select>
            <button type="button" class="btn primary" data-act="gen-cards">${icon('sparkles')}生成抽认卡</button>
          </div>`
        });
      } else if (this.cardIndex >= cards.length) {
        stage = `<div class="flash-done">
          <div class="done-badge">${icon('check-circle')}</div>
          <h3>这一轮背完了</h3>
          <p>认识 ${this.cardStats.known} 张 · 模糊 ${this.cardStats.fuzzy} 张 · 不认识 ${this.cardStats.unknown} 张</p>
          <div class="inline-actions">
            <button type="button" class="btn ghost" data-act="cards-restart">${icon('refresh')}再来一轮</button>
            <button type="button" class="btn primary" data-act="save-cards">${icon('save')}保存这套抽认卡</button>
          </div>
        </div>`;
      } else {
        const card = cards[this.cardIndex];
        const pct = Math.round((this.cardIndex / cards.length) * 100);
        stage = `<div class="flash-stage">
          <div class="flash-progress"><span>${this.cardIndex + 1} / ${cards.length}</span><div class="progress"><i style="width:${pct}%"></i></div></div>
          <button type="button" class="flashcard${this.cardFlipped ? ' flipped' : ''}" data-act="flip">
            <span class="flash-inner">
              <span class="flash-face front">
                <span class="flash-tag">${card.type === 'cloze' ? '填空' : '术语'}</span>
                <span class="flash-text">${escapeHtml(card.front)}</span>
                <span class="flash-hint">${escapeHtml(card.hint || '')} · 点击翻面</span>
              </span>
              <span class="flash-face back">
                <span class="flash-tag">答案</span>
                <span class="flash-text">${escapeHtml(card.back)}</span>
                <span class="flash-hint">再点一次翻回正面</span>
              </span>
            </span>
          </button>
          <div class="flash-controls">
            <button type="button" class="rate-btn unknown" data-act="rate" data-rate="0">不认识</button>
            <button type="button" class="rate-btn fuzzy" data-act="rate" data-rate="1">有点模糊</button>
            <button type="button" class="rate-btn known" data-act="rate" data-rate="2">认识</button>
          </div>
          <p class="flash-tip">先自己在心里回答，再翻面核对效果最好。</p>
        </div>`;
      }
      box.innerHTML = `<div class="card tool-panel">
        <div class="panel-head">
          <div><h3>背诵抽认卡</h3><p>术语与定义自动配对，翻面自测，记录背诵次数。</p></div>
          <div class="panel-actions">
            ${cards ? `<button type="button" class="btn ghost sm" data-act="gen-cards">重新生成</button>` : ''}
            ${cards ? `<button type="button" class="btn ghost sm" data-act="save-cards">${icon('save')}保存</button>` : ''}
          </div>
        </div>
        ${stage}
      </div>`;
    },

    generateCards() {
      const m = this.material();
      const count = Number(($('#card-count') && $('#card-count').value) || 20);
      const cards = CORE.buildFlashcards(this.text(), count);
      if (!cards.length) {
        toast('资料里没有找到可做成抽认卡的定义或关键句', 'warn');
        return;
      }
      this.cards = cards;
      this.cardIndex = 0;
      this.cardFlipped = false;
      this.cardStats = { known: 0, fuzzy: 0, unknown: 0 };
      this.renderFlashcardsPanel();
      toast(`已生成 ${cards.length} 张抽认卡`, 'success');
    },

    rateCard(rate) {
      if (!this.cards || !this.cards[this.cardIndex]) return;
      const card = this.cards[this.cardIndex];
      if (rate === 2) this.cardStats.known++;
      else if (rate === 1) this.cardStats.fuzzy++;
      else this.cardStats.unknown++;
      App.record({
        type: 'flashcard',
        knowledge_point: card.hint || card.term || '',
        correct: rate === 2 ? 1 : 0,
        total: 1,
        question_type: 'flashcard'
      });
      this.cardIndex++;
      this.cardFlipped = false;
      this.renderFlashcardsPanel();
    },

    saveCards() {
      if (!this.cards) return;
      const m = this.material();
      Store.put('learning_items', {
        kind: 'flashcards',
        title: `${m ? m.title : '资料'} · 抽认卡`,
        subject: m ? m.subject : '',
        material_id: m ? m.id : '',
        knowledge_point: this.kp,
        payload: { cards: this.cards }
      });
      toast('已保存这套抽认卡', 'success');
    },

    /* ---------------------------- 章节总结 ---------------------------- */

    renderSummaryPanel() {
      const m = this.material();
      const box = $('#tool-body');
      const s = this.summary;
      let content = '';
      if (s) {
        const sections = s.sections || [];
        if (sections.length) {
          content = `<div class="summary-meta">共 ${sections.length} 个章节 · ${s.stats ? s.stats.terms : sections.reduce(
            (n, x) => n + (x.terms || []).length,
            0
          )} 个核心概念 · ${s.stats ? s.stats.points : sections.reduce((n, x) => n + (x.points || []).length, 0)} 条要点</div>
          <div class="summary-sections">
            ${sections
              .map(
                (sec, i) => `<section class="summary-section">
                  <h4><span class="summary-index">${String(i + 1).padStart(2, '0')}</span>${escapeHtml(sec.title)}</h4>
                  ${
                    sec.terms && sec.terms.length
                      ? `<div class="summary-block"><span class="summary-label">核心概念</span>
                          <dl class="summary-terms">${sec.terms
                            .map(
                              (t) =>
                                `<div><dt>${escapeHtml(t.term)}</dt><dd>${escapeHtml(t.def)}</dd></div>`
                            )
                            .join('')}</dl></div>`
                      : ''
                  }
                  ${
                    sec.points && sec.points.length
                      ? `<div class="summary-block"><span class="summary-label">要点</span>
                          <ol class="summary-points">${sec.points
                            .map((p) => `<li>${escapeHtml(p)}</li>`)
                            .join('')}</ol></div>`
                      : ''
                  }
                  ${
                    sec.reminders && sec.reminders.length
                      ? `<div class="summary-block reminders"><span class="summary-label">易错提醒</span>
                          <ul>${sec.reminders.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul></div>`
                      : ''
                  }
                </section>`
              )
              .join('')}
          </div>`;
        } else if (s.points && s.points.length) {
          content = `<ol class="summary-list">${s.points
            .map((p) => `<li>${escapeHtml(p)}</li>`)
            .join('')}</ol>`;
        }
      }
      box.innerHTML = `<div class="card tool-panel">
        <div class="panel-head">
          <div><h3>章节总结</h3><p>按章节整理核心概念、要点和易错提醒，比逐句摘录更适合考前复习。</p></div>
          <div class="panel-actions">
            <button type="button" class="btn primary sm" data-act="gen-summary">${icon('sparkles')}生成详细总结</button>
            <button type="button" class="btn ghost sm" data-act="save-summary"${s ? '' : ' disabled'}>${icon('save')}保存</button>
            <button type="button" class="btn ghost sm" data-act="copy-summary"${s ? '' : ' disabled'}>${icon('copy')}复制</button>
            <button type="button" class="btn ghost sm" data-act="export-summary"${s ? '' : ' disabled'}>${icon('download')}导出 MD</button>
          </div>
        </div>
        <div class="summary-box">${
          content ||
          UI.emptyState({
            icon: 'note',
            title: '还没有生成总结',
            desc: `点击“生成详细总结”，会从《${m.title}》中按章节整理概念、要点和提醒。`
          })
        }</div>
      </div>`;
    },

    generateSummary() {
      const m = this.material();
      const summary = CORE.summarize(this.text(), {
        maxSections: 20,
        maxPoints: 5,
        title: `${m.title || '资料'} · 章节总结`
      });
      if (!summary.sections.length) {
        toast('这份资料内容太少，暂时无法总结', 'warn');
        return;
      }
      this.summary = summary;
      this.renderSummaryPanel();
      toast(`已生成 ${summary.sections.length} 个章节的详细总结`, 'success');
    },

    saveSummary() {
      if (!this.summary) return;
      const m = this.material();
      Store.put('learning_items', {
        kind: 'summary',
        title: `${m ? m.title : '资料'} · 章节总结`,
        subject: m ? m.subject : '',
        material_id: m ? m.id : '',
        knowledge_point: this.kp,
        payload: {
          sections: this.summary.sections || null,
          points: this.summary.points || [],
          text: this.summary.text || '',
          stats: this.summary.stats || null
        }
      });
      toast('已保存总结', 'success');
    },

    summaryToText() {
      const s = this.summary;
      if (!s) return '';
      if (s.text) return s.text;
      if (s.sections && s.sections.length) {
        return s.sections
          .map(
            (sec, i) =>
              `## ${i + 1}. ${sec.title}\n\n${(sec.terms || [])
                .map((t) => `- ${t.term}：${t.def}`)
                .join('\n')}\n\n${(sec.points || []).map((p, j) => `${j + 1}. ${p}`).join('\n')}`
          )
          .join('\n\n');
      }
      return (s.points || []).map((p, i) => `${i + 1}. ${p}`).join('\n');
    },

    copySummary() {
      if (!this.summary) return;
      const text = this.summaryToText();
      navigator.clipboard
        ? navigator.clipboard.writeText(text).then(
            () => toast('已复制到剪贴板', 'success'),
            () => toast('复制失败，请手动选择文本', 'warn')
          )
        : toast('当前浏览器不支持自动复制', 'warn');
    },

    exportSummary() {
      if (!this.summary) return;
      const m = this.material();
      const name = `${(m ? m.title : '章节总结').replace(/[\\/:*?"<>|]/g, '_')}-总结.md`;
      UI.download(name, this.summaryToText(), 'text/markdown;charset=utf-8');
      toast('已导出 Markdown', 'success');
    },

    /* ----------------------------- 自测题 ----------------------------- */

    renderQuizPanel() {
      const box = $('#tool-body');
      const ctx = {
        material: this.material(),
        text: this.text(),
        kp: this.kp
      };
      if (window.SNQuiz) {
        window.SNQuiz.render(box, ctx, this.pendingQuiz);
        this.pendingQuiz = null;
      } else {
        box.innerHTML = UI.loading('正在加载自测题模块…');
      }
    },

    /* ---------------------------- 已保存内容 ---------------------------- */

    renderSaved() {
      const box = $('#tool-body');
      const items = Store.all('learning_items').slice().sort((a, b) =>
        String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
      );
      const kinds = [
        { key: 'all', label: '全部' },
        { key: 'quiz', label: '试卷' },
        { key: 'flashcards', label: '抽认卡' },
        { key: 'mindmap', label: '思维导图' },
        { key: 'summary', label: '总结' }
      ];
      const filtered = this.savedFilter === 'all' ? items : items.filter((i) => i.kind === this.savedFilter);
      box.innerHTML = `<div class="card tool-panel">
        <div class="panel-head">
          <div><h3>已保存的学习内容</h3><p>生成过的试卷、抽认卡、导图和总结都收在这里，可反复打开。</p></div>
          <div class="chip-row">${kinds
            .map(
              (k) =>
                `<button type="button" class="chip${this.savedFilter === k.key ? ' active' : ''}" data-saved-filter="${k.key}">${k.label}</button>`
            )
            .join('')}</div>
        </div>
        ${
          filtered.length
            ? `<div class="saved-grid">${filtered
                .map((item) => {
                  const meta = this.savedMeta(item);
                  return `<article class="saved-card">
                    <div class="saved-top"><span class="badge kind-${item.kind}">${escapeHtml(meta.kindLabel)}</span><span class="muted small">${CORE.friendlyDate(
                    item.updated_at || item.created_at
                  )}</span></div>
                    <h4>${escapeHtml(item.title || '未命名内容')}</h4>
                    <p class="muted small">${escapeHtml(meta.desc)}</p>
                    <div class="saved-actions">
                      <button type="button" class="mini-btn" data-saved-open="${item.id}">${icon('play')}打开</button>
                      <button type="button" class="icon-btn small danger" data-saved-del="${item.id}" title="删除">${icon('trash')}</button>
                    </div>
                  </article>`;
                })
                .join('')}</div>`
            : UI.emptyState({
                icon: 'folder',
                title: '还没有保存的内容',
                desc: '在导图、抽认卡或自测题里点“保存”，就会出现在这里。'
              })
        }
      </div>`;
    },

    savedMeta(item) {
      if (item.kind === 'quiz') {
        const qs = (item.payload && item.payload.questions) || [];
        return { kindLabel: '试卷', desc: `${qs.length} 道题 · ${CORE.totalPoints(qs)} 分` };
      }
      if (item.kind === 'flashcards') {
        const cards = (item.payload && item.payload.cards) || [];
        return { kindLabel: '抽认卡', desc: `${cards.length} 张` };
      }
      if (item.kind === 'mindmap') return { kindLabel: '思维导图', desc: '可折叠结构图' };
      const p = item.payload || {};
      return {
        kindLabel: '总结',
        desc: p.sections && p.sections.length ? `${p.sections.length} 个章节的详细总结` : `${(p.points || []).length} 条要点`
      };
    },

    openSaved(item) {
      if (!item) return;
      if (item.kind === 'quiz') {
        this.pendingQuiz = item;
        this.tool = 'quiz';
        this.render();
        return;
      }
      if (item.kind === 'mindmap') {
        this.mindmap = (item.payload && item.payload.tree) || null;
        this.mindmapTitle = item.title;
        this.tool = 'mindmap';
        this.render();
        return;
      }
      if (item.kind === 'flashcards') {
        this.cards = (item.payload && item.payload.cards) || [];
        this.cardIndex = 0;
        this.cardFlipped = false;
        this.cardStats = { known: 0, fuzzy: 0, unknown: 0 };
        this.tool = 'flashcards';
        this.render();
        return;
      }
      if (item.kind === 'summary') {
        const p = item.payload || {};
        this.summary = {
          sections: Array.isArray(p.sections) ? p.sections : null,
          points: p.points || [],
          text: p.text || '',
          stats: p.stats || null
        };
        this.tool = 'summary';
        this.render();
      }
    },

    /* ---------------------------- 事件分发 ---------------------------- */

    onBodyClick(e) {
      const btn = e.target.closest('[data-act]');
      if (btn) {
        const act = btn.dataset.act;
        if (act === 'goto-materials') return App.go('materials');
        if (act === 'gen-mindmap') return this.generateMindmap();
        if (act === 'save-mindmap') return this.saveMindmap();
        if (act === 'export-mindmap') return this.exportMindmap();
        if (act === 'mm-expand') {
          $$('#mindmap-output details').forEach((d) => (d.open = true));
          return;
        }
        if (act === 'mm-collapse') {
          $$('#mindmap-output details').forEach((d) => (d.open = false));
          return;
        }
        if (act === 'gen-cards') return this.generateCards();
        if (act === 'flip') {
          this.cardFlipped = !this.cardFlipped;
          return this.renderFlashcardsPanel();
        }
        if (act === 'rate') return this.rateCard(Number(btn.dataset.rate));
        if (act === 'cards-restart') {
          this.cardIndex = 0;
          this.cardFlipped = false;
          this.cardStats = { known: 0, fuzzy: 0, unknown: 0 };
          return this.renderFlashcardsPanel();
        }
        if (act === 'save-cards') return this.saveCards();
        if (act === 'gen-summary') return this.generateSummary();
        if (act === 'save-summary') return this.saveSummary();
        if (act === 'copy-summary') return this.copySummary();
        if (act === 'export-summary') return this.exportSummary();
      }
      const filter = e.target.closest('[data-saved-filter]');
      if (filter) {
        this.savedFilter = filter.dataset.savedFilter;
        return this.renderSaved();
      }
      const open = e.target.closest('[data-saved-open]');
      if (open) {
        const item = Store.get('learning_items', open.dataset.savedOpen);
        return this.openSaved(item);
      }
      const del = e.target.closest('[data-saved-del]');
      if (del) {
        const item = Store.get('learning_items', del.dataset.savedDel);
        if (!item) return;
        UI.confirmBox(`删除《${item.title || '这条内容'}》？`, { danger: true, okText: '删除' }).then((ok) => {
          if (!ok) return;
          Store.remove('learning_items', item.id);
          toast('已删除', 'success');
          this.renderSaved();
        });
      }
    }
  };

  window.SNTools = Tools;

  App.register('tools', {
    title: '学习工具',
    show() {
      Tools.show();
    }
  });

  Tools.init();
})();
