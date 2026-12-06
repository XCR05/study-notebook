/* =========================================================================
 * quiz-enhanced.js —— 多题型自测（第三轮需求）
 * -------------------------------------------------------------------------
 * 支持：单选、多选、判断、填空、名词解释、简答、论述。
 *   · 可按题型、难度、章节/知识点出题
 *   · 随机组卷：自定义题量、题型占比、难度分布
 *   · 选择/判断/填空自动判分；主观题手动标记对错
 *   · 答错一键加入错题本（自动带上题目、我的答案、正确答案、知识点）
 *   · 试卷可保存到 learning_items，反复重做
 *   · AI 可用时优先让 AI 出题，失败自动回退到本地算法
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Store = window.SNStore;
  const AI = window.SNAI;
  const UI = window.SNUI;
  const App = window.SNApp;
  const { $, $$, escapeHtml, icon, toast } = UI;

  const ALL_TYPES = ['single', 'multiple', 'judge', 'fill', 'term', 'short', 'essay'];

  function letter(i) {
    return String.fromCharCode(65 + i);
  }

  function allocate(total, weights) {
    const keys = Object.keys(weights).filter((k) => weights[k] > 0);
    const sum = keys.reduce((s, k) => s + weights[k], 0);
    const out = {};
    if (!sum || total <= 0) return out;
    const base = {};
    let used = 0;
    for (const k of keys) {
      base[k] = Math.floor((total * weights[k]) / sum);
      used += base[k];
    }
    let rest = total - used;
    const order = keys
      .map((k) => ({ k, frac: (total * weights[k]) / sum - base[k] }))
      .sort((a, b) => b.frac - a.frac);
    let i = 0;
    while (rest > 0 && order.length) {
      const k = order[i % order.length].k;
      base[k] = (base[k] || 0) + 1;
      rest--;
      i++;
    }
    for (const k of keys) if (base[k] > 0) out[k] = base[k];
    return out;
  }

  const Quiz = {
    container: null,
    ctx: null,
    materialId: '',
    view: 'setup', // setup | running | result
    questions: [],
    index: 0,
    responses: {},
    results: null,
    submitted: false,
    recorded: new Set(),
    savedId: null,
    title: '',
    meta: null,
    config: { types: ['single', 'judge', 'fill'], difficulty: 'medium', count: 10 },
    loading: false,
    genMode: '',

    /* ------------------------------ 入口 ------------------------------ */

    render(container, ctx, savedItem) {
      this.container = container;
      if (savedItem && savedItem.payload && Array.isArray(savedItem.payload.questions)) {
        this.loadSaved(savedItem);
      }
      this.ctx = ctx || { text: '', material: null, kp: '' };
      if (ctx && ctx.material) this.materialId = ctx.material.id;

      if (!this.ctx.text || !String(this.ctx.text).trim()) {
        container.innerHTML = `<div class="card">${UI.emptyState({
          icon: 'list',
          title: '这份资料没有可出题的正文',
          desc: '换一份资料，或先在资料编辑里补充内容。'
        })}</div>`;
        return;
      }
      if (this.view === 'running') this.renderRunner();
      else if (this.view === 'result') this.renderResult();
      else this.renderSetup();
    },

    reset() {
      this.view = 'setup';
      this.questions = [];
      this.index = 0;
      this.responses = {};
      this.results = null;
      this.submitted = false;
      this.recorded = new Set();
      this.savedId = null;
      this.title = '';
      this.meta = null;
      this.genMode = '';
    },

    loadSaved(item) {
      this.questions = item.payload.questions.map((q) => Object.assign({}, q));
      this.config = Object.assign({}, this.config, item.payload.config || {});
      this.title = item.title || '已保存试卷';
      this.savedId = item.id;
      this.meta = item.payload.meta || { materialTitle: item.subject || '' };
      this.view = 'running';
      this.index = 0;
      this.responses = {};
      this.results = null;
      this.submitted = false;
      this.recorded = new Set();
      toast('已载入保存的试卷，可重新作答', 'info');
    },

    /* ------------------------------ 出题设置 ------------------------------ */

    renderSetup() {
      const ctx = this.ctx;
      const ai = AI.status();
      const terms = this.materialTerms();
      const typeChecks = ALL_TYPES.map((t) => {
        const checked = this.config.types.includes(t) ? ' checked' : '';
        return `<label class="type-check${checked ? ' on' : ''}">
          <input type="checkbox" name="qtype" value="${t}"${checked} />
          <span>${CORE.TYPE_LABEL[t]}</span>
          <em>${CORE.TYPE_POINTS[t]} 分</em>
        </label>`;
      }).join('');
      const termBlock = `<div class="term-section">
        <div class="term-section-head">
          <div>
            <h4>${icon('note')}名词解释</h4>
            <p>${
              terms.length
                ? `资料中识别到 ${terms.length} 个术语。可以先看术语表，再逐条练习：写下自己的解释，再对照参考答案自评。`
                : '资料中暂时没有识别到“术语：定义”结构。可以在资料里用「## 章节」和「术语：定义」的格式补充。'
            }</p>
          </div>
          <button type="button" class="btn soft sm" data-qact="term-practice"${terms.length ? '' : ' disabled'}>
            ${icon('play')}专项练习${terms.length ? `（${Math.min(terms.length, 20)}）` : ''}
          </button>
        </div>
        ${
          terms.length
            ? `<details class="term-glossary">
                <summary>展开术语表（${terms.length}）</summary>
                <div class="term-glossary-list">
                  ${terms
                    .map(
                      (t) => `<div class="term-row"><strong>${escapeHtml(t.term)}</strong><span>${escapeHtml(
                        t.def
                      )}</span></div>`
                    )
                    .join('')}
                </div>
              </details>`
            : ''
        }
      </div>`;
      this.container.innerHTML = `<div class="card quiz-setup">
        <div class="panel-head">
          <div><h3>自测题</h3><p>基于《${escapeHtml(ctx.material ? ctx.material.title : '资料')}》出题，每题附标准答案和解析。</p></div>
          <span class="badge ${ai.available ? 'green' : 'subtle'}">${ai.available ? 'AI 出题' : '本地出题'}</span>
        </div>
        ${termBlock}
        <div class="config-block">
          <span class="config-label">题型（可多选）</span>
          <div class="type-checks" id="quiz-types">${typeChecks}</div>
        </div>
        <div class="config-row">
          <label class="field inline"><span>难度</span>
            <select id="quiz-difficulty" class="select">
              <option value="easy"${this.config.difficulty === 'easy' ? ' selected' : ''}>简单</option>
              <option value="medium"${this.config.difficulty === 'medium' ? ' selected' : ''}>中等</option>
              <option value="hard"${this.config.difficulty === 'hard' ? ' selected' : ''}>困难</option>
            </select>
          </label>
          <label class="field inline"><span>题量</span>
            <input id="quiz-count" type="number" min="1" max="50" value="${this.config.count || 10}" />
          </label>
          <span class="config-note">${this.ctx.kp ? '范围：' + escapeHtml(this.ctx.kp) : '范围：全部章节'}</span>
        </div>
        <div class="quiz-actions">
          <button type="button" class="btn primary" data-qact="generate">${icon('sparkles')}生成题目</button>
          <button type="button" class="btn ghost" data-qact="paper">${icon('list')}随机组卷</button>
          <span class="muted small">${ai.available ? 'AI 失败会自动改用本地出题' : '未配置 AI，使用本地算法出题'}</span>
        </div>
        <div id="quiz-loading"></div>
      </div>`;
      this.bindContainer();
    },

    /** 从当前资料中抽取去重后的术语 */
    materialTerms() {
      const text = (this.ctx && this.ctx.text) || '';
      const seen = new Set();
      const out = [];
      for (const d of CORE.extractDefinitions(text)) {
        const term = String(d.term || '').trim();
        if (!term || term.length < 2 || seen.has(term)) continue;
        if (!d.def || d.def.length < 6) continue;
        seen.add(term);
        out.push({ term, def: d.def, section: d.section || '' });
      }
      return out;
    },

    startTermPractice() {
      const terms = this.materialTerms();
      if (!terms.length) {
        toast('资料里没有识别到可练习的术语', 'warn');
        return;
      }
      const picked = CORE.shuffle(terms, CORE.mulberry32(Date.now() % 100000)).slice(0, 20);
      const material = this.ctx.material;
      const questions = picked.map((t, i) => ({
        id: `term_${Date.now().toString(36)}_${i}`,
        type: 'term',
        question: `名词解释：${t.term}`,
        options: [],
        answer: t.def,
        acceptable: [],
        explanation: `参考要点：${t.def}`,
        knowledge_point: t.section || t.term,
        difficulty: 'medium',
        points: CORE.TYPE_POINTS.term,
        subject: material ? material.subject : '',
        chapter: material ? material.chapter : ''
      }));
      this.begin(questions, {
        mode: 'local',
        materialTitle: material ? material.title : '资料',
        title: `${material ? material.title : '资料'} · 名词解释专项`,
        config: { types: ['term'], difficulty: 'medium', count: questions.length },
        meta: { termPractice: true }
      });
      toast(`已生成 ${questions.length} 个名词解释练习`, 'success');
    },

    readConfig() {
      const types = $$('input[name=qtype]:checked', this.container).map((el) => el.value);
      const difficulty = $('#quiz-difficulty') ? $('#quiz-difficulty').value : 'medium';
      let count = Number($('#quiz-count') ? $('#quiz-count').value : 10) || 10;
      count = Math.max(1, Math.min(50, Math.round(count)));
      return { types, difficulty, count };
    },

    async generate() {
      if (this.loading) return;
      const cfg = this.readConfig();
      if (!cfg.types.length) {
        toast('请至少选择一种题型', 'warn');
        return;
      }
      this.config = cfg;
      this.loading = true;
      const loadingBox = $('#quiz-loading');
      if (loadingBox) loadingBox.innerHTML = UI.loading('正在生成题目，请稍候…');
      $$('[data-qact=generate], [data-qact=paper]', this.container).forEach((b) => (b.disabled = true));
      try {
        const res = await AI.makeQuiz({
          text: this.ctx.text,
          materialTitle: this.ctx.material ? this.ctx.material.title : '资料',
          subject: this.ctx.material ? this.ctx.material.subject : '',
          chapter: this.ctx.material ? this.ctx.material.chapter : '',
          types: cfg.types,
          count: cfg.count,
          difficulty: cfg.difficulty,
          knowledgePoints: this.ctx.kp ? [this.ctx.kp] : [],
          seed: Math.floor(Math.random() * 1e9)
        });
        if (!res.questions || !res.questions.length) {
          throw new Error('没有生成出题目，可能是资料内容太少');
        }
        this.begin(res.questions, {
          mode: res.mode,
          materialTitle: this.ctx.material ? this.ctx.material.title : '资料',
          title: `${this.ctx.material ? this.ctx.material.title : '资料'} · 自测题${
            this.ctx.kp ? '（' + this.ctx.kp + '）' : ''
          }`,
          config: cfg,
          meta: res.meta
        });
        if (res.warning) toast(res.warning, 'warn', 4200);
        else toast(res.mode === 'ai' ? 'AI 出题完成' : '题目已生成', 'success');
      } catch (e) {
        toast(e.message || '生成失败', 'error');
        if (loadingBox) loadingBox.innerHTML = '';
        $$('[data-qact=generate], [data-qact=paper]', this.container).forEach((b) => (b.disabled = false));
      } finally {
        this.loading = false;
      }
    },

    begin(questions, info) {
      this.questions = questions;
      this.meta = info.meta || {};
      this.title = info.title || '自测题';
      this.config = info.config || this.config;
      this.genMode = info.mode || 'offline';
      this.view = 'running';
      this.index = 0;
      this.responses = {};
      this.results = null;
      this.submitted = false;
      this.recorded = new Set();
      this.savedId = null;
      this.renderRunner();
      const el = this.container.querySelector('.quiz-runner');
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    },

    /* ------------------------------ 答题界面 ------------------------------ */

    renderRunner() {
      const q = this.questions[this.index];
      if (!q) {
        this.view = 'setup';
        this.renderSetup();
        return;
      }
      const total = this.questions.length;
      const pct = Math.round((this.index / total) * 100);
      const dots = this.questions
        .map((item, i) => {
          const answered = this.responses[i] != null && this.responses[i] !== '' && !(Array.isArray(this.responses[i]) && !this.responses[i].length);
          return `<button type="button" class="q-dot${i === this.index ? ' current' : ''}${answered ? ' answered' : ''}" data-qact="jump" data-i="${i}" title="第 ${i + 1} 题">${i + 1}</button>`;
        })
        .join('');
      const savedBtn = this.savedId
        ? `<button type="button" class="btn ghost sm" data-qact="save" disabled>${icon('check')}已保存</button>`
        : `<button type="button" class="btn ghost sm" data-qact="save">${icon('save')}保存试卷</button>`;
      this.container.innerHTML = `<div class="card quiz-runner">
        <div class="quiz-top">
          <button type="button" class="btn ghost sm" data-qact="exit">${icon('chevron-left')}退出</button>
          <span class="quiz-title">${escapeHtml(this.title)}</span>
          <span class="quiz-counter">${this.index + 1} / ${total}</span>
          ${savedBtn}
        </div>
        <div class="progress quiz-progress"><i style="width:${pct}%"></i></div>
        <div class="question-card">
          <div class="q-tags">
            <span class="badge blue">${escapeHtml(CORE.TYPE_LABEL[q.type] || '题目')}</span>
            <span class="badge subtle">${UI.difficultyLabel(q.difficulty)}</span>
            <span class="badge subtle">${q.points || CORE.TYPE_POINTS[q.type]} 分</span>
            ${q.knowledge_point ? `<span class="q-kp">知识点：${escapeHtml(q.knowledge_point)}</span>` : ''}
          </div>
          <div class="q-text">${escapeHtml(q.question).replace(/\n/g, '<br>')}</div>
          ${this.answerInputHTML(q, this.index)}
        </div>
        <div class="quiz-nav">
          <button type="button" class="btn ghost sm" data-qact="prev"${this.index === 0 ? ' disabled' : ''}>${icon('chevron-left')}上一题</button>
          <div class="q-dots">${dots}</div>
          <button type="button" class="btn ghost sm" data-qact="next"${this.index >= total - 1 ? ' disabled' : ''}>下一题${icon('chevron-right')}</button>
          <button type="button" class="btn primary sm" data-qact="submit">${icon('check-circle')}提交判分</button>
        </div>
      </div>`;
      this.bindContainer();
    },

    answerInputHTML(q, i) {
      const resp = this.responses[i];
      if (q.type === 'single' || q.type === 'judge') {
        return `<div class="option-list">${(q.options || [])
          .map(
            (opt, oi) =>
              `<button type="button" class="option${Number(resp) === oi ? ' selected' : ''}" data-qact="pick" data-opt="${oi}">
                <span class="option-key">${q.type === 'judge' ? (oi === 0 ? '✓' : '✕') : letter(oi)}</span>
                <span class="option-text">${escapeHtml(opt)}</span>
              </button>`
          )
          .join('')}</div>`;
      }
      if (q.type === 'multiple') {
        const arr = Array.isArray(resp) ? resp.map(Number) : [];
        return `<p class="q-tip">可多选，选全才得分。</p>
        <div class="option-list">${(q.options || [])
          .map(
            (opt, oi) =>
              `<button type="button" class="option${arr.includes(oi) ? ' selected' : ''}" data-qact="toggle" data-opt="${oi}">
                <span class="option-key">${letter(oi)}</span>
                <span class="option-text">${escapeHtml(opt)}</span>
              </button>`
          )
          .join('')}</div>`;
      }
      if (q.type === 'fill') {
        return `<p class="q-tip">填空只需写出关键词，标点、空格和大小写不影响判分。</p>
          <input type="text" class="fill-input" id="quiz-fill" data-i="${i}" value="${escapeHtml(
          typeof resp === 'string' ? resp : ''
        )}" placeholder="在这里填写答案" autocomplete="off" />`;
      }
      return `<p class="q-tip">主观题请先自己书写答案，再展开参考答案对照，最后在结果页手动标记对错。</p>
        <textarea class="subjective-input" id="quiz-subjective" data-i="${i}" rows="4" placeholder="写下你的答案（不会自动判分）">${escapeHtml(
        typeof resp === 'string' ? resp : ''
      )}</textarea>
        <details class="ref-answer"><summary>${icon('book')}查看参考答案</summary>
          <div class="ref-body"><strong>参考答案</strong><p>${escapeHtml(q.answer || '')}</p>
          ${q.explanation ? `<strong>评分要点</strong><p>${escapeHtml(q.explanation)}</p>` : ''}</div>
        </details>`;
    },

    bindContainer() {
      const c = this.container;
      if (!c) return;
      c.onclick = (e) => this.onClick(e);
      c.oninput = (e) => {
        const t = e.target;
        if (!t) return;
        if (t.id === 'quiz-fill' || t.id === 'quiz-subjective') {
          this.responses[this.index] = t.value;
          const dot = c.querySelector(`.q-dot[data-i="${this.index}"]`);
          if (dot && t.value.trim()) dot.classList.add('answered');
        }
      };
      c.onchange = (e) => {
        if (e.target && e.target.name === 'qtype') {
          const on = e.target.checked;
          e.target.closest('.type-check').classList.toggle('on', on);
        }
      };
    },

    onClick(e) {
      const btn = e.target.closest('[data-qact]');
      if (!btn) return;
      const act = btn.dataset.qact;
      if (act === 'generate') return this.generate();
      if (act === 'paper') return this.openPaper();
      if (act === 'term-practice') return this.startTermPractice();
      if (act === 'pick') {
        this.responses[this.index] = Number(btn.dataset.opt);
        this.renderRunner();
        return;
      }
      if (act === 'toggle') {
        const oi = Number(btn.dataset.opt);
        const cur = Array.isArray(this.responses[this.index]) ? this.responses[this.index].slice() : [];
        const pos = cur.indexOf(oi);
        if (pos >= 0) cur.splice(pos, 1);
        else cur.push(oi);
        this.responses[this.index] = cur.sort((a, b) => a - b);
        this.renderRunner();
        return;
      }
      if (act === 'prev' && this.index > 0) {
        this.index--;
        this.renderRunner();
        return;
      }
      if (act === 'next' && this.index < this.questions.length - 1) {
        this.index++;
        this.renderRunner();
        return;
      }
      if (act === 'jump') {
        this.index = Number(btn.dataset.i) || 0;
        this.renderRunner();
        return;
      }
      if (act === 'submit') return this.submit();
      if (act === 'exit') {
        UI.confirmBox('退出本次答题？已作答内容不会保存。', { okText: '退出' }).then((ok) => {
          if (!ok) return;
          this.view = 'setup';
          this.renderSetup();
        });
        return;
      }
      if (act === 'save') return this.savePaper();
      if (act === 'retry') {
        this.view = 'running';
        this.index = 0;
        this.responses = {};
        this.results = null;
        this.submitted = false;
        this.recorded = new Set();
        this.renderRunner();
        return;
      }
      if (act === 'new') {
        this.view = 'setup';
        this.renderSetup();
        return;
      }
      if (act === 'mark' || act === 'add-mistake' || act === 'add-all-mistakes') {
        return this.resultAction(act, btn);
      }
    },

    /* ------------------------------ 判分与结果 ------------------------------ */

    submit() {
      const unanswered = this.questions.filter((q, i) => {
        const r = this.responses[i];
        if (Array.isArray(r)) return !r.length;
        return r == null || String(r).trim() === '';
      }).length;
      const doSubmit = () => {
        const results = this.questions.map((q, i) => {
          const g = CORE.gradeQuestion(q, this.responses[i]);
          return Object.assign({}, g, { response: this.responses[i], points: q.points || CORE.TYPE_POINTS[q.type] });
        });
        this.results = results;
        this.submitted = true;
        this.view = 'result';
        // 自动判分的题直接记录学习数据
        this.questions.forEach((q, i) => {
          const r = results[i];
          if (r.auto) {
            App.record({
              type: 'quiz',
              knowledge_point: q.knowledge_point,
              correct: r.correct ? 1 : 0,
              total: 1,
              question_type: q.type,
              difficulty: q.difficulty,
              ref_id: this.savedId || ''
            });
            this.recorded.add(i);
          }
        });
        this.renderResult();
        const el = this.container.querySelector('.quiz-result');
        if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      };
      if (unanswered > 0) {
        UI.confirmBox(`还有 ${unanswered} 道题没有作答，确定提交吗？`, { okText: '仍然提交' }).then((ok) => {
          if (ok) doSubmit();
        });
      } else {
        doSubmit();
      }
    },

    score() {
      if (!this.results) return { score: 0, total: CORE.totalPoints(this.questions), autoTotal: 0, manualTotal: 0 };
      return CORE.scoreQuiz(this.questions, this.results);
    },

    renderResult() {
      const s = this.score();
      const pct = s.total ? Math.round((s.score / s.total) * 100) : 0;
      const autoCount = this.results.filter((r) => r.auto).length;
      const manualLeft = this.results.filter((r) => !r.auto && r.correct == null).length;
      const wrongIdx = this.results
        .map((r, i) => (r.correct === false ? i : -1))
        .filter((i) => i >= 0);
      const items = this.questions
        .map((q, i) => {
          const r = this.results[i];
          const status = r.correct === true ? 'correct' : r.correct === false ? 'wrong' : 'pending';
          const statusText = r.correct === true ? '答对' : r.correct === false ? '答错' : '待标记';
          const my = this.userAnswerText(i);
          let correctText = '';
          if (q.type === 'single' || q.type === 'judge') correctText = q.options[Number(q.answer)] || '';
          else if (q.type === 'multiple') correctText = (q.answer || []).map((x) => `${letter(x)}. ${q.options[x]}`).join('；');
          else correctText = q.answer || '';
          const markButtons =
            !r.auto
              ? `<div class="mark-row">
                  <span>对照参考答案后标记：</span>
                  <button type="button" class="btn ghost sm${r.correct === true ? ' active' : ''}" data-qact="mark" data-i="${i}" data-ok="1">${icon('check')}我答对了</button>
                  <button type="button" class="btn ghost sm${r.correct === false ? ' active' : ''}" data-qact="mark" data-i="${i}" data-ok="0">${icon('x')}我答错了</button>
                </div>`
              : '';
          return `<div class="result-item ${status}">
            <div class="result-item-head">
              <span class="badge blue">${escapeHtml(CORE.TYPE_LABEL[q.type])}</span>
              <span class="result-status ${status}">${statusText}</span>
              <span class="muted small">${q.points || CORE.TYPE_POINTS[q.type]} 分${q.knowledge_point ? ' · ' + escapeHtml(q.knowledge_point) : ''}</span>
            </div>
            <div class="result-q">${escapeHtml(q.question).replace(/\n/g, '<br>')}</div>
            <div class="result-answers">
              <p><span class="ans-label">我的答案</span>${escapeHtml(my || '（未作答）')}</p>
              <p><span class="ans-label">正确答案</span>${escapeHtml(correctText || '—')}</p>
            </div>
            ${markButtons}
            ${q.explanation ? `<details class="explain"><summary>解析</summary><div>${escapeHtml(q.explanation).replace(/\n/g, '<br>')}</div></details>` : ''}
            ${
              r.correct === false
                ? `<button type="button" class="btn ghost sm" data-qact="add-mistake" data-i="${i}">${icon('plus')}加入错题本</button>`
                : ''
            }
          </div>`;
        })
        .join('');

      this.container.innerHTML = `<div class="card quiz-result">
        <div class="result-head">
          <div class="score-ring" style="--pct:${pct}"><strong>${s.score}</strong><span>/ ${s.total}</span></div>
          <div class="result-summary">
            <h3>${pct >= 85 ? '掌握得不错' : pct >= 60 ? '继续巩固一下' : '这块还需要再练'}</h3>
            <p>自动判分 ${autoCount} 题${manualLeft ? `，还有 ${manualLeft} 道主观题待手动标记` : ''}。总分 ${s.total} 分，当前 ${s.score} 分。</p>
            <p class="muted small">${escapeHtml(this.title)}${this.genMode === 'ai' ? ' · AI 出题' : ''}</p>
          </div>
          <div class="result-actions">
            <button type="button" class="btn primary sm" data-qact="retry">${icon('refresh')}重做这套</button>
            ${this.savedId ? '' : `<button type="button" class="btn ghost sm" data-qact="save">${icon('save')}保存试卷</button>`}
            <button type="button" class="btn ghost sm" data-qact="add-all-mistakes"${wrongIdx.length ? '' : ' disabled'}>${icon('plus')}错题全部收录</button>
            <button type="button" class="btn ghost sm" data-qact="new">${icon('list')}再出一套</button>
          </div>
        </div>
        <div class="result-list">${items}</div>
      </div>`;
      this.bindContainer();
    },

    userAnswerText(i) {
      const q = this.questions[i];
      const r = this.responses[i];
      if (r == null || r === '' || (Array.isArray(r) && !r.length)) return '';
      if (q.type === 'single' || q.type === 'judge') return q.options[Number(r)] || '';
      if (q.type === 'multiple') return r.map((x) => `${letter(x)}. ${q.options[x]}`).join('；');
      return String(r);
    },

    resultAction(act, btn) {
      if (act === 'mark') {
        const i = Number(btn.dataset.i);
        const ok = btn.dataset.ok === '1';
        if (this.results[i].correct !== null && this.results[i].correct === ok) return;
        this.results[i].correct = ok;
        this.results[i].auto = false;
        if (!this.recorded.has(i)) {
          App.record({
            type: 'quiz',
            knowledge_point: this.questions[i].knowledge_point,
            correct: ok ? 1 : 0,
            total: 1,
            question_type: this.questions[i].type,
            difficulty: this.questions[i].difficulty,
            ref_id: this.savedId || ''
          });
          this.recorded.add(i);
        }
        this.renderResult();
        return;
      }
      if (act === 'add-mistake') {
        const i = Number(btn.dataset.i);
        this.addOne(i);
        return;
      }
      if (act === 'add-all-mistakes') {
        let n = 0;
        this.results.forEach((r, i) => {
          if (r.correct === false) {
            this.addOne(i, true);
            n++;
          }
        });
        toast(n ? `已收录 ${n} 道错题` : '没有需要收录的错题', n ? 'success' : 'info');
      }
    },

    addOne(i, silent) {
      const q = this.questions[i];
      const my = this.userAnswerText(i);
      if (!window.SNStudy) return;
      window.SNStudy.addFromQuestion(q, my, { source: 'quiz' });
      if (!silent) toast('已加入错题本，记得按计划复习', 'success');
    },

    savePaper() {
      if (!this.questions.length) return;
      if (this.savedId) {
        toast('这份试卷已经保存过了', 'info');
        return;
      }
      const item = Store.put('learning_items', {
        kind: 'quiz',
        title: this.title,
        subject: this.ctx && this.ctx.material ? this.ctx.material.subject : '',
        material_id: this.ctx && this.ctx.material ? this.ctx.material.id : '',
        knowledge_point: this.ctx ? this.ctx.kp : '',
        payload: {
          questions: this.questions,
          config: this.config,
          meta: this.meta
        }
      });
      this.savedId = item.id;
      toast('试卷已保存，可在「已保存」里重做', 'success');
      if (this.view === 'running') this.renderRunner();
      else if (this.view === 'result') this.renderResult();
    },

    /* ------------------------------ 随机组卷 ------------------------------ */

    openPaper() {
      const defaults = {
        single: 40,
        multiple: 15,
        judge: 20,
        fill: 25,
        term: 0,
        short: 0,
        essay: 0
      };
      const rows = ALL_TYPES.map(
        (t) => `<label class="ratio-row">
          <span>${CORE.TYPE_LABEL[t]}</span>
          <input type="number" min="0" max="100" step="5" id="ratio-${t}" value="${defaults[t]}" />
          <em>%</em>
        </label>`
      ).join('');
      const body = `<p class="hint">设置各题型占比与难度分布，系统按比例抽题并打乱顺序。占比会自动归一化。</p>
        <div class="paper-config">
          <label class="field inline"><span>总题量</span><input id="paper-count" type="number" min="1" max="50" value="20" /></label>
          <div class="paper-col"><span class="config-label">题型占比</span>${rows}</div>
          <div class="paper-col"><span class="config-label">难度分布</span>
            <label class="ratio-row"><span>简单</span><input type="number" min="0" max="100" step="5" id="diff-easy" value="30" /><em>%</em></label>
            <label class="ratio-row"><span>中等</span><input type="number" min="0" max="100" step="5" id="diff-medium" value="50" /><em>%</em></label>
            <label class="ratio-row"><span>困难</span><input type="number" min="0" max="100" step="5" id="diff-hard" value="20" /><em>%</em></label>
          </div>
        </div>`;
      const modal = UI.openModal({ title: '随机组卷', wide: true, bodyHTML: body });
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn primary" data-act="go">${icon('sparkles')}生成试卷</button>`;
      modal.footer.querySelector('[data-act=cancel]').addEventListener('click', () => modal.close());
      modal.footer.querySelector('[data-act=go]').addEventListener('click', () => {
        const total = Math.max(1, Math.min(50, Number($('#paper-count').value) || 20));
        const weights = {};
        for (const t of ALL_TYPES) weights[t] = Math.max(0, Number($('#ratio-' + t).value) || 0);
        const typeCounts = allocate(total, weights);
        if (!Object.keys(typeCounts).length) return toast('请至少给一个题型设置占比', 'warn');
        const mixW = {
          easy: Math.max(0, Number($('#diff-easy').value) || 0),
          medium: Math.max(0, Number($('#diff-medium').value) || 0),
          hard: Math.max(0, Number($('#diff-hard').value) || 0)
        };
        if (!mixW.easy && !mixW.medium && !mixW.hard) mixW.medium = 1;
        modal.close();
        const res = CORE.generateQuiz({
          text: this.ctx.text,
          materialTitle: this.ctx.material ? this.ctx.material.title : '资料',
          subject: this.ctx.material ? this.ctx.material.subject : '',
          chapter: this.ctx.material ? this.ctx.material.chapter : '',
          types: Object.keys(typeCounts),
          count: total,
          typeCounts,
          difficultyMix: mixW,
          knowledgePoints: this.ctx.kp ? [this.ctx.kp] : [],
          seed: Math.floor(Math.random() * 1e9),
          shuffleQuestions: true
        });
        if (!res.questions.length) {
          toast('资料内容不足，未能组卷', 'warn');
          return;
        }
        this.begin(res.questions, {
          mode: 'offline',
          title: `${this.ctx.material ? this.ctx.material.title : '资料'} · 随机试卷`,
          config: { types: Object.keys(typeCounts), difficulty: 'mixed', count: total },
          meta: res.meta
        });
        toast(`已生成 ${res.questions.length} 道题`, 'success');
      });
    }
  };

  window.SNQuiz = Quiz;
})();
