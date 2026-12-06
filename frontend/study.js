/* =========================================================================
 * study.js —— 易错题本 + 易混淆知识点（第二轮需求）
 * -------------------------------------------------------------------------
 * 易错题：
 *   · 手动录入 / 自测答错一键收录
 *   · 按科目、知识点、状态、收录时间筛选与搜索
 *   · 重新作答、自动或自评判分、间隔重复（1/2/4/7/15/30 天）
 *   · 错题总数 / 已掌握 / 待复习、按知识点统计高频错题
 *   · 导出 Markdown
 * 易混淆知识点：
 *   · 成对（最多 4 个）对比、核心区别、口诀、易错点、来源
 *   · AI 或本地模板生成口诀
 *   · 随机描述判断自测，标记「已分清」
 *   · 导出 Markdown
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Store = window.SNStore;
  const AI = window.SNAI;
  const UI = window.SNUI;
  const App = window.SNApp;
  const { $, $$, escapeHtml, icon, toast } = UI;

  const LETTERS = 'ABCDEFGH';

  const Study = {
    mistakeFilter: { q: '', subject: '', kp: '', status: 'all', range: 'all' },
    confusionFilter: { q: '', subject: '', status: 'all', unclearFirst: true },
    review: null,
    reviewModal: null,
    test: null,
    testModal: null,

    init() {
      // 易错题
      $('#btn-add-mistake').addEventListener('click', () => this.openMistakeForm());
      $('#btn-export-mistakes').addEventListener('click', () => this.exportMistakes());
      $('#btn-review-due').addEventListener('click', () => this.startReview());
      $('#mistake-search').addEventListener(
        'input',
        UI.debounce((e) => {
          this.mistakeFilter.q = e.target.value.trim();
          this.renderMistakeList();
        }, 160)
      );
      ['#mistake-subject', '#mistake-kp', '#mistake-status', '#mistake-range'].forEach((sel) => {
        $(sel).addEventListener('change', (e) => {
          const key = { '#mistake-subject': 'subject', '#mistake-kp': 'kp', '#mistake-status': 'status', '#mistake-range': 'range' }[sel];
          this.mistakeFilter[key] = e.target.value;
          this.renderMistakeList();
        });
      });
      $('#mistake-list').addEventListener('click', (e) => this.onMistakeClick(e));
      $('#mistake-hotspots').addEventListener('click', (e) => {
        const row = e.target.closest('[data-hot-kp]');
        if (!row) return;
        this.focusKnowledgePoint(row.dataset.hotKp);
      });

      // 易混淆
      $('#btn-add-confusion').addEventListener('click', () => this.openConfusionForm());
      $('#btn-export-confusions').addEventListener('click', () => this.exportConfusions());
      $('#btn-confusion-test').addEventListener('click', () => this.openTest());
      $('#confusion-search').addEventListener(
        'input',
        UI.debounce((e) => {
          this.confusionFilter.q = e.target.value.trim();
          this.renderConfusionList();
        }, 160)
      );
      ['#confusion-subject', '#confusion-status'].forEach((sel) => {
        $(sel).addEventListener('change', (e) => {
          this.confusionFilter[sel === '#confusion-subject' ? 'subject' : 'status'] = e.target.value;
          this.renderConfusionList();
        });
      });
      $('#confusion-unclear-first').addEventListener('change', (e) => {
        this.confusionFilter.unclearFirst = e.target.checked;
        this.renderConfusionList();
      });
      $('#confusion-list').addEventListener('click', (e) => this.onConfusionClick(e));
    },

    /* ============================ 易错题 ============================ */

    showMistakes() {
      this.renderMistakes();
    },

    renderMistakes() {
      const rows = Store.all('mistake_book');
      const mastered = rows.filter((m) => m.mastered).length;
      const due = rows.filter((m) => CORE.isDue(m)).length;
      const accuracyRecords = Store.all('study_records').filter((r) => r.type === 'quiz');
      const answered = accuracyRecords.reduce((s, r) => s + (Number(r.total_count) || 0), 0);
      const correct = accuracyRecords.reduce((s, r) => s + (Number(r.correct_count) || 0), 0);
      const accuracy = answered ? Math.round((correct / answered) * 100) : null;
      $('#mistake-stats').innerHTML = [
        { label: '错题总数', value: rows.length, cls: '' },
        { label: '已掌握', value: mastered, cls: 'green' },
        { label: '待复习', value: rows.length - mastered, cls: 'orange' },
        { label: '今日到期', value: due, cls: 'red' },
        { label: '自测正确率', value: accuracy == null ? '—' : accuracy + '%', cls: '' }
      ]
        .map(
          (s) => `<div class="stat-cell ${s.cls}"><strong>${escapeHtml(String(s.value))}</strong><span>${s.label}</span></div>`
        )
        .join('');
      this.fillMistakeFilters();
      this.renderMistakeList();
      this.renderHotspots();
      const btn = $('#btn-review-due');
      const pending = rows.filter((m) => !m.mastered).length + rows.filter((m) => m.mastered && CORE.isDue(m)).length;
      btn.querySelector('span').textContent = pending ? `开始复习（${pending}）` : '开始复习';
      btn.disabled = pending === 0;
    },

    fillMistakeFilters() {
      const rows = Store.all('mistake_book');
      const subjects = CORE.uniq(rows.map((r) => r.subject).filter(Boolean)).sort((a, b) => a.localeCompare(b, 'zh'));
      const kps = CORE.uniq(rows.map((r) => r.knowledge_point).filter(Boolean)).sort((a, b) => a.localeCompare(b, 'zh'));
      const selS = $('#mistake-subject');
      selS.innerHTML = `<option value="">全部科目</option>${subjects
        .map((s) => `<option value="${escapeHtml(s)}"${s === this.mistakeFilter.subject ? ' selected' : ''}>${escapeHtml(s)}</option>`)
        .join('')}`;
      const selK = $('#mistake-kp');
      selK.innerHTML = `<option value="">全部知识点</option>${kps
        .map((s) => `<option value="${escapeHtml(s)}"${s === this.mistakeFilter.kp ? ' selected' : ''}>${escapeHtml(s)}</option>`)
        .join('')}`;
      $('#mistake-status').value = this.mistakeFilter.status;
      $('#mistake-range').value = this.mistakeFilter.range;
    },

    filteredMistakes() {
      const f = this.mistakeFilter;
      let rows = Store.all('mistake_book').slice();
      if (f.subject) rows = rows.filter((m) => (m.subject || '未分类') === f.subject);
      if (f.kp) rows = rows.filter((m) => (m.knowledge_point || '') === f.kp);
      if (f.status === 'pending') rows = rows.filter((m) => !m.mastered);
      else if (f.status === 'mastered') rows = rows.filter((m) => m.mastered);
      if (f.range !== 'all') {
        const cutoff = Date.now() - Number(f.range) * 86400000;
        rows = rows.filter((m) => new Date(m.created_at).getTime() >= cutoff);
      }
      const kw = f.q.toLowerCase();
      if (kw) {
        rows = rows.filter((m) =>
          [m.question, m.my_answer, m.correct_answer, m.reason, m.knowledge_point, m.subject, m.chapter].some((v) =>
            String(v || '').toLowerCase().includes(kw)
          )
        );
      }
      return CORE.sortForReview(rows, new Date()).reverse().sort((a, b) => {
        const am = a.mastered ? 1 : 0;
        const bm = b.mastered ? 1 : 0;
        if (am !== bm) return am - bm;
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
    },

    renderMistakeList() {
      const rows = this.filteredMistakes();
      const box = $('#mistake-list');
      if (!rows.length) {
        box.innerHTML = `<div class="card">${UI.emptyState({
          icon: 'alert',
          title: Store.all('mistake_book').length ? '没有符合条件的错题' : '错题本还是空的',
          desc: Store.all('mistake_book').length
            ? '调整筛选条件，或点“录入错题”新增一道。'
            : '做自测时答错的题可以一键收录，也可以手动录入平时做错的题。',
          action: '<button type="button" class="btn primary" data-mact="add">录入第一道错题</button>'
        })}</div>`;
        return;
      }
      box.innerHTML = rows
        .map((m) => {
          const status = CORE.mistakeStatus(m);
          const type = CORE.TYPE_LABEL[m.question_type] || '题目';
          return `<article class="card mistake-card" data-id="${m.id}">
            <div class="mistake-top">
              <span class="badge blue">${escapeHtml(type)}</span>
              <span class="badge subtle">${escapeHtml(m.subject || '未分类')}</span>
              ${m.knowledge_point ? `<span class="badge subtle">${escapeHtml(m.knowledge_point)}</span>` : ''}
              <span class="status-tag ${status.key}">${status.label}</span>
              <time class="muted small">收录 ${CORE.formatDate(m.created_at)}</time>
            </div>
            <div class="mistake-question">${escapeHtml(m.question || '（未填写题目）').replace(/\n/g, '<br>')}</div>
            ${
              Array.isArray(m.options) && m.options.length
                ? `<div class="mistake-options">${m.options
                    .map((o, i) => `<span><b>${LETTERS[i]}</b>${escapeHtml(o)}</span>`)
                    .join('')}</div>`
                : ''
            }
            <div class="answer-compare">
              <div class="answer-box wrong"><span>我的答案</span><p>${escapeHtml(m.my_answer || '（未填写）')}</p></div>
              <div class="answer-box right"><span>正确答案</span><p>${escapeHtml(m.correct_answer || '（未填写）')}</p></div>
            </div>
            ${m.reason ? `<p class="mistake-reason"><strong>错误原因：</strong>${escapeHtml(m.reason)}</p>` : ''}
            <div class="mistake-meta">
              <span>已复习 ${m.review_count || 0} 次</span>
              <span>${m.mastered ? `下次复习 ${m.next_review_at ? CORE.formatDate(m.next_review_at) : '—'}` : '当前：待复习'}</span>
              ${m.last_review_at ? `<span>上次 ${CORE.friendlyDate(m.last_review_at)}</span>` : ''}
            </div>
            <div class="card-foot mistake-actions">
              <button type="button" class="mini-btn primary-ghost" data-mact="review">${icon('play')}复习</button>
              <button type="button" class="mini-btn" data-mact="edit">${icon('edit')}编辑</button>
              <button type="button" class="mini-btn" data-mact="master">${icon('check')}${m.mastered ? '取消掌握' : '标记掌握'}</button>
              <button type="button" class="icon-btn small danger" data-mact="del" title="删除">${icon('trash')}</button>
            </div>
          </article>`;
        })
        .join('');
    },

    renderHotspots() {
      const box = $('#mistake-hotspots');
      const rows = Store.all('mistake_book');
      if (!rows.length) {
        box.innerHTML = '';
        box.hidden = true;
        return;
      }
      box.hidden = false;
      const map = new Map();
      for (const m of rows) {
        const kp = m.knowledge_point || '未标注知识点';
        if (!map.has(kp)) map.set(kp, { kp, total: 0, pending: 0, mastered: 0 });
        const item = map.get(kp);
        item.total++;
        if (m.mastered) item.mastered++;
        else item.pending++;
      }
      const list = Array.from(map.values()).sort((a, b) => b.pending - a.pending || b.total - a.total).slice(0, 6);
      const max = Math.max(1, ...list.map((x) => x.total));
      box.innerHTML = `<div class="card-head"><h3>高频错题知识点</h3><span class="muted small">点击可筛选</span></div>
        <div class="hot-list">${list
          .map(
            (x) => `<button type="button" class="hot-row" data-hot-kp="${escapeHtml(x.kp)}">
              <span class="hot-name">${escapeHtml(x.kp)}</span>
              <span class="hot-bar"><i style="width:${Math.round((x.total / max) * 100)}%"></i></span>
              <span class="muted small">${x.total} 题 · 待复习 ${x.pending}</span>
            </button>`
          )
          .join('')}</div>`;
    },

    onMistakeClick(e) {
      const act = e.target.closest('[data-mact]');
      const card = e.target.closest('.mistake-card');
      if (e.target.closest('[data-mact="add"]')) return this.openMistakeForm();
      if (!act || !card) return;
      const m = Store.get('mistake_book', card.dataset.id);
      if (!m) return;
      const action = act.dataset.mact;
      if (action === 'review') this.startReview([m]);
      else if (action === 'edit') this.openMistakeForm(m);
      else if (action === 'del') {
        UI.confirmBox('删除这道错题？', { danger: true, okText: '删除' }).then((ok) => {
          if (!ok) return;
          Store.remove('mistake_book', m.id);
          toast('已删除', 'success');
          this.renderMistakes();
        });
      } else if (action === 'master') {
        if (m.mastered) {
          Store.put('mistake_book', {
            id: m.id,
            mastered: false,
            stage: 0,
            correct_streak: 0,
            next_review_at: CORE.nowISO()
          });
          toast('已取消掌握，回到复习队列', 'success');
        } else {
          const patch = CORE.reviewMistake(m, true);
          Store.put('mistake_book', Object.assign({}, m, patch, { mastered: true }));
          toast(`已标记为掌握，下次复习 ${CORE.formatDate(patch.next_review_at)}`, 'success');
        }
        this.renderMistakes();
      }
    },

    focusKnowledgePoint(kp) {
      this.mistakeFilter = { q: '', subject: '', kp: kp || '', status: 'all', range: 'all' };
      $('#mistake-search').value = '';
      this.renderMistakes();
    },

    /** 可自动判分的题目结构；返回 null 表示需要自评 */
    objectiveOf(m) {
      const type = m.question_type;
      if (type === 'fill') {
        if (!m.correct_answer) return null;
        return { type: 'fill', answer: m.correct_answer, acceptable: m.acceptable || [] };
      }
      if (!Array.isArray(m.options) || !m.options.length) return null;
      if (type === 'single' || type === 'judge' || type === 'multiple') {
        let ans = m.answer_index;
        if (ans == null) {
          if (type === 'multiple') {
            ans = String(m.correct_answer || '')
              .split(/[；;,、]/)
              .map((t) => m.options.findIndex((o) => o === t.trim()))
              .filter((i) => i >= 0);
          } else {
            ans = m.options.findIndex((o) => o === String(m.correct_answer || '').trim());
          }
        }
        if (ans == null || (Array.isArray(ans) && !ans.length)) return null;
        return { type, options: m.options, answer: ans };
      }
      return null;
    },

    /* --------------------------- 错题复习 --------------------------- */

    startReview(specific) {
      const all = Store.all('mistake_book');
      let queue;
      if (specific && specific.length) queue = specific;
      else {
        const pending = all.filter((m) => !m.mastered);
        const dueMastered = all.filter((m) => m.mastered && CORE.isDue(m));
        queue = CORE.sortForReview(pending.concat(dueMastered));
      }
      if (!queue.length) {
        toast('暂时没有需要复习的错题', 'info');
        return;
      }
      this.review = { queue, idx: 0, mode: 'answer', pick: null, input: '', correct: null, done: 0 };
      this.reviewModal = UI.openModal({
        title: '错题复习',
        wide: true,
        bodyHTML: '',
        onClose: () => {
          this.review = null;
          this.renderMistakes();
        }
      });
      this.renderReview();
    },

    applyReview(m, correct) {
      const patch = CORE.reviewMistake(m, correct);
      Store.put('mistake_book', Object.assign({}, m, patch));
      App.record({
        type: 'mistake_review',
        knowledge_point: m.knowledge_point,
        correct: correct ? 1 : 0,
        total: 1,
        question_type: m.question_type,
        ref_id: m.id
      });
      return patch;
    },

    renderReview() {
      const r = this.review;
      const modal = this.reviewModal;
      if (!r || !modal) return;
      if (r.idx >= r.queue.length) {
        const total = r.queue.length;
        modal.body.innerHTML = `<div class="review-done">
          <div class="done-badge">${icon('check-circle')}</div>
          <h3>本轮复习完成</h3>
          <p>共复习 ${total} 道错题。答对的题会按 1→2→4→7→15→30 天逐步拉长复习间隔，答错的题会重新回到队列。</p>
        </div>`;
        modal.footer.innerHTML = `<span class="modal-hint">已复习 ${total} 道</span><button type="button" class="btn primary" data-ract="close">完成</button>`;
        modal.footer.querySelector('[data-ract=close]').addEventListener('click', () => modal.close());
        this.renderMistakes();
        return;
      }
      const m = r.queue[r.idx];
      const obj = this.objectiveOf(m);
      let answerArea = '';
      if (obj && (obj.type === 'single' || obj.type === 'judge')) {
        answerArea = `<div class="option-list review-options">${obj.options
          .map(
            (o, i) =>
              `<button type="button" class="option${r.pick === i ? ' selected' : ''}" data-rpick="${i}">
                <span class="option-key">${obj.type === 'judge' ? (i === 0 ? '✓' : '✕') : LETTERS[i]}</span>
                <span class="option-text">${escapeHtml(o)}</span>
              </button>`
          )
          .join('')}</div>`;
      } else if (obj && obj.type === 'multiple') {
        answerArea = `<p class="q-tip">多选，选全才正确。</p><div class="option-list review-options">${obj.options
          .map(
            (o, i) =>
              `<button type="button" class="option${Array.isArray(r.pick) && r.pick.includes(i) ? ' selected' : ''}" data-rpick="${i}">
                <span class="option-key">${LETTERS[i]}</span><span class="option-text">${escapeHtml(o)}</span>
              </button>`
          )
          .join('')}</div>`;
      } else if (m.question_type === 'fill') {
        answerArea = `<input type="text" class="fill-input" id="review-input" placeholder="填写答案…" value="${escapeHtml(
          typeof r.input === 'string' ? r.input : ''
        )}" />`;
      } else {
        answerArea = `<p class="q-tip">这道题需要自己书写/口述答案，再对照参考答案自评。</p>
          <textarea id="review-input" class="subjective-input" rows="4" placeholder="写下你的答案（可选）">${escapeHtml(
            typeof r.input === 'string' ? r.input : ''
          )}</textarea>`;
      }
      let feedback = '';
      if (r.mode === 'feedback') {
        feedback = `<div class="review-feedback ${r.correct ? 'ok' : 'bad'}">
          <strong>${r.correct ? '答对了！' : '这次没答对，已重新放入复习队列。'}</strong>
          <p><span class="ans-label">正确答案</span>${escapeHtml(m.correct_answer || '（未填写）')}</p>
          ${m.reason ? `<p><span class="ans-label">错误原因</span>${escapeHtml(m.reason)}</p>` : ''}
          ${r.patch ? `<p class="muted small">下次复习：${CORE.formatDate(r.patch.next_review_at)} · 已复习 ${
            r.patch.review_count
          } 次</p>` : ''}
        </div>`;
      }
      modal.body.innerHTML = `<div class="review-head">
          <span class="badge blue">${escapeHtml(CORE.TYPE_LABEL[m.question_type] || '题目')}</span>
          <span class="badge subtle">${escapeHtml(m.subject || '未分类')}</span>
          ${m.knowledge_point ? `<span class="badge subtle">${escapeHtml(m.knowledge_point)}</span>` : ''}
          <span class="muted small">第 ${r.idx + 1} / ${r.queue.length} 题</span>
        </div>
        <div class="progress review-progress"><i style="width:${Math.round((r.idx / r.queue.length) * 100)}%"></i></div>
        <div class="review-question">${escapeHtml(m.question || '').replace(/\n/g, '<br>')}</div>
        ${answerArea}
        ${feedback}`;
      if (r.mode === 'feedback') {
        modal.footer.innerHTML = `<button type="button" class="btn ghost" data-ract="close">结束</button>
          <button type="button" class="btn primary" data-ract="next">${r.idx + 1 >= r.queue.length ? '完成' : '下一题'}${icon('chevron-right')}</button>`;
      } else if (obj) {
        modal.footer.innerHTML = `<button type="button" class="btn ghost" data-ract="close">结束</button>
          <button type="button" class="btn primary" data-ract="submit">${icon('check')}提交答案</button>`;
      } else {
        modal.footer.innerHTML = `<button type="button" class="btn ghost" data-ract="close">结束</button>
          <button type="button" class="btn ghost" data-ract="reveal">${icon('book')}查看答案</button>`;
      }
      modal.footer.onclick = (e) => {
        const btn = e.target.closest('[data-ract]');
        if (!btn) return;
        const act = btn.dataset.ract;
        if (act === 'close') return modal.close();
        if (act === 'next') {
          r.idx++;
          r.mode = 'answer';
          r.pick = null;
          r.input = '';
          r.correct = null;
          r.patch = null;
          return this.renderReview();
        }
        if (act === 'reveal') {
          r.input = $('#review-input') ? $('#review-input').value : '';
          r.mode = 'reveal';
          return this.renderReveal(m);
        }
        if (act === 'submit') return this.gradeReview(m, obj);
        if (act === 'mark') return this.markReview(m, btn.dataset.ok === '1');
        if (act === 'save') return;
      };
      modal.body.oninput = (e) => {
        if (e.target.id === 'review-input') r.input = e.target.value;
      };
      modal.body.onclick = (e) => {
        const btn = e.target.closest('[data-rpick]');
        if (!btn) return;
        const i = Number(btn.dataset.rpick);
        if (obj && obj.type === 'multiple') {
          const arr = Array.isArray(r.pick) ? r.pick.slice() : [];
          const pos = arr.indexOf(i);
          if (pos >= 0) arr.splice(pos, 1);
          else arr.push(i);
          r.pick = arr.sort((a, b) => a - b);
        } else {
          r.pick = i;
        }
        this.renderReview();
        if (r.input) {
          const input = $('#review-input');
          if (input) input.value = r.input;
        }
      };
    },

    gradeReview(m, obj) {
      const r = this.review;
      let response;
      if (obj.type === 'multiple') response = Array.isArray(r.pick) ? r.pick : [];
      else if (obj.type === 'fill') response = r.input || '';
      else response = r.pick;
      if (
        response == null ||
        response === '' ||
        (Array.isArray(response) && !response.length)
      ) {
        toast('请先作答', 'warn');
        return;
      }
      const g = CORE.gradeQuestion(obj, response);
      this.markReview(m, g.correct);
    },

    renderReveal(m) {
      const r = this.review;
      const modal = this.reviewModal;
      const obj = this.objectiveOf(m);
      modal.body.innerHTML = `<div class="review-head"><span class="badge blue">${escapeHtml(
        CORE.TYPE_LABEL[m.question_type] || '题目'
      )}</span><span class="muted small">第 ${r.idx + 1} / ${r.queue.length} 题</span></div>
        <div class="review-question">${escapeHtml(m.question || '').replace(/\n/g, '<br>')}</div>
        <div class="answer-compare">
          <div class="answer-box wrong"><span>我的答案</span><p>${escapeHtml(r.input || '（未作答）')}</p></div>
          <div class="answer-box right"><span>参考答案</span><p>${escapeHtml(m.correct_answer || '（未填写）')}</p></div>
        </div>
        ${m.reason ? `<p class="mistake-reason"><strong>错误原因：</strong>${escapeHtml(m.reason)}</p>` : ''}
        <p class="q-tip">对照参考答案后，请如实标记：</p>`;
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-ract="close">结束</button>
        <button type="button" class="btn ghost" data-ract="mark" data-ok="1">${icon('check')}我答对了</button>
        <button type="button" class="btn primary" data-ract="mark" data-ok="0">${icon('x')}我答错了</button>`;
    },

    markReview(m, correct) {
      const r = this.review;
      const patch = this.applyReview(m, correct);
      r.mode = 'feedback';
      r.correct = correct;
      r.patch = patch;
      r.queue[r.idx] = Object.assign({}, m, patch);
      if (correct) this.reviewDone = (this.reviewDone || 0) + 1;
      this.renderReview();
      setTimeout(() => {
        const fb = this.reviewModal && this.reviewModal.body.querySelector('.review-feedback');
        if (fb) fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 60);
    },

    /* --------------------------- 错题表单 --------------------------- */

    openMistakeForm(prefill) {
      const isNew = !prefill;
      const m = prefill || {
        subject: '',
        chapter: '',
        knowledge_point: '',
        question_type: 'single',
        question: '',
        my_answer: '',
        correct_answer: '',
        reason: '',
        options: []
      };
      const subjects = App.subjects();
      const body = `<div class="form-grid">
          <label class="field"><span>科目</span><input id="ms-subject" type="text" list="ms-subjects" value="${escapeHtml(
        m.subject || ''
      )}" placeholder="生物 / 历史…" /></label>
          <label class="field"><span>章节（可选）</span><input id="ms-chapter" type="text" value="${escapeHtml(m.chapter || '')}" /></label>
          <label class="field"><span>知识点</span><input id="ms-kp" type="text" value="${escapeHtml(m.knowledge_point || '')}" placeholder="例如：有氧呼吸" /></label>
          <label class="field"><span>题型</span>
            <select id="ms-type" class="select">${Object.keys(CORE.TYPE_LABEL)
              .map(
                (t) =>
                  `<option value="${t}"${t === (m.question_type || 'single') ? ' selected' : ''}>${CORE.TYPE_LABEL[t]}</option>`
              )
              .join('')}</select>
          </label>
        </div>
        <datalist id="ms-subjects">${subjects.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('')}</datalist>
        <label class="field"><span>题目 *</span><textarea id="ms-question" rows="3" placeholder="完整题目">${escapeHtml(
          m.question || ''
        )}</textarea></label>
        <div class="form-grid two">
          <label class="field"><span>我的错误答案</span><textarea id="ms-my" rows="2" placeholder="当时写成了什么">${escapeHtml(
            m.my_answer || ''
          )}</textarea></label>
          <label class="field"><span>正确答案</span><textarea id="ms-correct" rows="2" placeholder="正确内容；选择题可写 A / 选项文字">${escapeHtml(
            m.correct_answer || ''
          )}</textarea></label>
        </div>
        <label class="field"><span>错误原因</span><textarea id="ms-reason" rows="2" placeholder="为什么错？记混了什么？">${escapeHtml(
          m.reason || ''
        )}</textarea></label>
        <label class="field"><span>选项（可选，选择题用）</span><textarea id="ms-options" rows="3" placeholder="每行一个选项，例如：&#10;线粒体&#10;细胞质基质&#10;叶绿体&#10;细胞核">${escapeHtml(
          (m.options || []).join('\n')
        )}</textarea></label>
        <p class="hint">填写选项后，复习时可以像考试一样重新选择并自动判分；不填则按主观题自评。</p>`;
      const modal = UI.openModal({ title: isNew ? '录入错题' : '编辑错题', wide: true, bodyHTML: body });
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn primary" data-act="save">${icon('save')}${isNew ? '保存' : '更新'}</button>`;
      modal.footer.querySelector('[data-act=cancel]').addEventListener('click', () => modal.close());
      modal.footer.querySelector('[data-act=save]').addEventListener('click', () => {
        const question = $('#ms-question').value.trim();
        if (!question) return toast('请填写题目', 'warn');
        const type = $('#ms-type').value;
        const options = $('#ms-options')
          .value.split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        let correct = $('#ms-correct').value.trim();
        let answerIndex = m.answer_index;
        if (options.length && (type === 'single' || type === 'multiple' || type === 'judge')) {
          if (type === 'judge') {
            // 判断题固定两个选项
            options.splice(0, options.length, '正确', '错误');
            answerIndex = /错/.test(correct) ? 1 : 0;
            correct = options[answerIndex];
          } else if (type === 'single' || type === 'multiple') {
            const letters = (correct.match(/\b[A-H]\b/gi) || []).map((x) => LETTERS.indexOf(x.toUpperCase()));
            const valid = CORE.uniq(letters.filter((i) => i >= 0 && i < options.length)).sort((a, b) => a - b);
            if (valid.length) {
              answerIndex = type === 'single' ? valid[0] : valid;
              correct = valid.map((i) => options[i]).join('；');
            } else {
              const exact = options.findIndex((o) => o === correct);
              if (exact >= 0) answerIndex = type === 'single' ? exact : [exact];
              else {
                answerIndex = null;
                toast('没有在选项里找到正确答案，将按自评模式复习', 'warn');
              }
            }
          }
        } else {
          answerIndex = null;
          if (type === 'judge' && !options.length) {
            options.push('正确', '错误');
            answerIndex = /错/.test(correct) ? 1 : 0;
          }
        }
        const row = {
          id: m.id,
          subject: $('#ms-subject').value.trim() || '未分类',
          chapter: $('#ms-chapter').value.trim(),
          knowledge_point: $('#ms-kp').value.trim(),
          question_type: type,
          question,
          my_answer: $('#ms-my').value.trim(),
          correct_answer: correct,
          reason: $('#ms-reason').value.trim(),
          options,
          answer_index: answerIndex,
          acceptable: options.length ? [] : [correct].filter(Boolean)
        };
        if (isNew) {
          row.mastered = false;
          row.stage = 0;
          row.correct_streak = 0;
          row.review_count = 0;
          row.next_review_at = CORE.nowISO();
          row.source = 'manual';
        }
        Store.put('mistake_book', row);
        modal.close();
        toast(isNew ? '错题已保存' : '错题已更新', 'success');
        this.renderMistakes();
        App.refreshBadges();
      });
    },

    /** 自测答错时调用：把题目补进错题本（带去重） */
    addFromQuestion(q, myAnswer, opts) {
      if (!q) return;
      const options = opts || {};
      const exists = Store.all('mistake_book').some(
        (m) => m.question === q.question && (m.subject || '') === (q.subject || '')
      );
      if (exists) {
        toast('这道题已经在错题本里了', 'info');
        return;
      }
      let correct = '';
      if (q.type === 'single' || q.type === 'judge') correct = (q.options || [])[q.answer] || '';
      else if (q.type === 'multiple') correct = (q.answer || []).map((i) => (q.options || [])[i]).join('；');
      else correct = q.answer || '';
      const row = {
        subject: q.subject || '未分类',
        chapter: q.chapter || '',
        knowledge_point: q.knowledge_point || '',
        question_type: q.type || 'single',
        question: q.question || '',
        my_answer: myAnswer || '',
        correct_answer: correct,
        reason: options.reason || '自测题答错，相关知识点还需要巩固',
        options: q.options || [],
        answer_index: q.answer != null ? q.answer : null,
        acceptable: q.acceptable || [],
        mastered: false,
        stage: 0,
        correct_streak: 0,
        review_count: 0,
        next_review_at: CORE.nowISO(),
        source: options.source || 'quiz'
      };
      Store.put('mistake_book', row);
      App.refreshBadges();
    },

    exportMistakes() {
      const rows = Store.all('mistake_book');
      if (!rows.length) return toast('还没有错题可以导出', 'info');
      const md = CORE.exportMistakesMarkdown(rows);
      UI.download(`易错题本-${CORE.formatDate(new Date())}.md`, md, 'text/markdown;charset=utf-8');
      toast('已导出 Markdown 文件', 'success');
    },

    /* ========================= 易混淆知识点 ========================= */

    showConfusions() {
      this.renderConfusions();
    },

    renderConfusions() {
      const rows = Store.all('confusion_pairs');
      const mastered = rows.filter((c) => c.mastered).length;
      $('#confusion-stats').innerHTML = [
        { label: '对比组总数', value: rows.length, cls: '' },
        { label: '已分清', value: mastered, cls: 'green' },
        { label: '待区分', value: rows.length - mastered, cls: 'orange' }
      ]
        .map((s) => `<div class="stat-cell ${s.cls}"><strong>${s.value}</strong><span>${s.label}</span></div>`)
        .join('');
      const subjects = CORE.uniq(rows.map((r) => r.subject).filter(Boolean)).sort((a, b) => a.localeCompare(b, 'zh'));
      $('#confusion-subject').innerHTML = `<option value="">全部科目</option>${subjects
        .map(
          (s) =>
            `<option value="${escapeHtml(s)}"${s === this.confusionFilter.subject ? ' selected' : ''}>${escapeHtml(s)}</option>`
        )
        .join('')}`;
      $('#confusion-status').value = this.confusionFilter.status;
      $('#confusion-unclear-first').checked = this.confusionFilter.unclearFirst;
      this.renderConfusionList();
    },

    filteredConfusions() {
      const f = this.confusionFilter;
      let rows = Store.all('confusion_pairs').slice();
      if (f.subject) rows = rows.filter((c) => (c.subject || '未分类') === f.subject);
      if (f.status === 'pending') rows = rows.filter((c) => !c.mastered);
      else if (f.status === 'mastered') rows = rows.filter((c) => c.mastered);
      const kw = f.q.toLowerCase();
      if (kw) {
        rows = rows.filter((c) =>
          [
            c.subject,
            c.difference,
            c.mnemonic,
            c.pitfalls,
            c.source,
            ...(c.concepts || []).flatMap((x) => [x.name, x.desc])
          ].some((v) => String(v || '').toLowerCase().includes(kw))
        );
      }
      if (f.unclearFirst) {
        rows.sort((a, b) => Number(!!a.mastered) - Number(!!b.mastered) || String(b.updated_at).localeCompare(String(a.updated_at)));
      } else {
        rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
      }
      return rows;
    },

    renderConfusionList() {
      const rows = this.filteredConfusions();
      const box = $('#confusion-list');
      if (!rows.length) {
        box.innerHTML = `<div class="card">${UI.emptyState({
          icon: 'layers',
          title: Store.all('confusion_pairs').length ? '没有符合条件的对比' : '还没有易混淆知识点',
          desc: Store.all('confusion_pairs').length
            ? '调整搜索条件试试。'
            : '把总记混的概念成对录进来，写下核心区别和口诀，再用「混淆点自测」检查自己。',
          action: '<button type="button" class="btn primary" data-cact="add">新增第一组对比</button>'
        })}</div>`;
        return;
      }
      box.innerHTML = rows
        .map((c) => {
          const concepts = Array.isArray(c.concepts) ? c.concepts : [];
          return `<article class="card confusion-card" data-id="${c.id}">
            <div class="confusion-top">
              <span class="badge subtle">${escapeHtml(c.subject || '未分类')}</span>
              <span class="status-tag ${c.mastered ? 'mastered' : 'pending'}">${c.mastered ? '已分清' : '待区分'}</span>
              <time class="muted small">更新 ${CORE.friendlyDate(c.updated_at)}</time>
            </div>
            <div class="concept-grid" style="--n:${concepts.length}">
              ${concepts
                .map(
                  (x, i) => `<div class="concept-box">
                    <span class="concept-index">${LETTERS[i]}</span>
                    <h4>${escapeHtml(x.name || '概念')}</h4>
                    <p>${escapeHtml(x.desc || '（暂无描述）')}</p>
                  </div>`
                )
                .join('')}
            </div>
            <div class="difference-row"><strong>核心区别</strong><p>${escapeHtml(c.difference || '（未填写）')}</p></div>
            ${
              c.mnemonic
                ? `<div class="mnemonic"><span>💡 记忆口诀</span><p>${escapeHtml(c.mnemonic)}</p></div>`
                : ''
            }
            ${c.pitfalls ? `<div class="pitfall"><strong>易错点</strong><p>${escapeHtml(c.pitfalls)}</p></div>` : ''}
            ${c.source ? `<p class="source-line">资料来源：${escapeHtml(c.source)}</p>` : ''}
            <div class="card-foot confusion-actions">
              <button type="button" class="mini-btn primary-ghost" data-cact="test">${icon('play')}自测</button>
              <button type="button" class="mini-btn" data-cact="edit">${icon('edit')}编辑</button>
              <button type="button" class="mini-btn" data-cact="master">${icon('check')}${c.mastered ? '取消已分清' : '标记已分清'}</button>
              <button type="button" class="icon-btn small danger" data-cact="del" title="删除">${icon('trash')}</button>
            </div>
          </article>`;
        })
        .join('');
    },

    onConfusionClick(e) {
      if (e.target.closest('[data-cact="add"]')) return this.openConfusionForm();
      const act = e.target.closest('[data-cact]');
      const card = e.target.closest('.confusion-card');
      if (!act || !card) return;
      const c = Store.get('confusion_pairs', card.dataset.id);
      if (!c) return;
      const action = act.dataset.cact;
      if (action === 'edit') this.openConfusionForm(c);
      else if (action === 'test') this.openTest([c]);
      else if (action === 'master') {
        Store.put('confusion_pairs', { id: c.id, mastered: !c.mastered });
        toast(c.mastered ? '已改回待区分' : '已标记为分清', 'success');
        this.renderConfusions();
      } else if (action === 'del') {
        UI.confirmBox('删除这组易混淆知识点？', { danger: true, okText: '删除' }).then((ok) => {
          if (!ok) return;
          Store.remove('confusion_pairs', c.id);
          toast('已删除', 'success');
          this.renderConfusions();
        });
      }
    },

    openConfusionForm(prefill) {
      const isNew = !prefill;
      const c = prefill || {
        subject: '',
        concepts: [
          { name: '', desc: '' },
          { name: '', desc: '' }
        ],
        difference: '',
        mnemonic: '',
        pitfalls: '',
        source: ''
      };
      const concepts = (c.concepts && c.concepts.length ? c.concepts : [{ name: '', desc: '' }, { name: '', desc: '' }]).slice();
      const conceptRows = () =>
        concepts
          .map(
            (x, i) => `<div class="concept-edit" data-i="${i}">
              <div class="concept-edit-head"><span>概念 ${LETTERS[i]}</span>${
                concepts.length > 2 ? `<button type="button" class="link-btn danger-text" data-remove-concept="${i}">删除</button>` : ''
              }</div>
              <input class="concept-name" type="text" value="${escapeHtml(x.name || '')}" placeholder="概念名称" data-name="${i}" />
              <textarea class="concept-desc" rows="2" placeholder="这个概念的核心描述（自测时用来判断）" data-desc="${i}">${escapeHtml(
                x.desc || ''
              )}</textarea>
            </div>`
          )
          .join('');
      const body = `<div class="form-grid">
          <label class="field"><span>科目</span><input id="cf-subject" type="text" list="cf-subjects" value="${escapeHtml(
        c.subject || ''
      )}" placeholder="生物 / 历史…" /></label>
          <label class="field"><span>资料来源</span><input id="cf-source" type="text" value="${escapeHtml(c.source || '')}" placeholder="例如：生物笔记 · 第三章" /></label>
        </div>
        <datalist id="cf-subjects">${App.subjects().map((s) => `<option value="${escapeHtml(s)}"></option>`).join('')}</datalist>
        <div class="concept-edit-list" id="concept-list">${conceptRows()}</div>
        <button type="button" class="btn ghost sm" id="add-concept" ${concepts.length >= 4 ? 'disabled' : ''}>${icon('plus')}再加一个概念</button>
        <label class="field"><span>核心区别 *</span><textarea id="cf-diff" rows="2" placeholder="一句话说清最关键的差别">${escapeHtml(
          c.difference || ''
        )}</textarea></label>
        <label class="field"><span>记忆口诀</span>
          <div class="input-with-btn"><textarea id="cf-mnemonic" rows="2" placeholder="一句好记的口诀（可让 AI 生成）">${escapeHtml(
            c.mnemonic || ''
          )}</textarea>
          <button type="button" class="btn soft sm" id="gen-mnemonic">${icon('sparkles')}AI 生成</button></div>
        </label>
        <label class="field"><span>易错点</span><textarea id="cf-pitfalls" rows="2" placeholder="考试时最容易混在哪里">${escapeHtml(
          c.pitfalls || ''
        )}</textarea></label>`;
      const modal = UI.openModal({ title: isNew ? '新增易混淆对比' : '编辑易混淆对比', wide: true, bodyHTML: body });
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn primary" data-act="save">${icon('save')}${isNew ? '保存' : '更新'}</button>`;

      const syncConcepts = () => {
        $$('.concept-name', modal.body).forEach((inp) => {
          const i = Number(inp.dataset.name);
          if (concepts[i]) concepts[i].name = inp.value;
        });
        $$('.concept-desc', modal.body).forEach((inp) => {
          const i = Number(inp.dataset.desc);
          if (concepts[i]) concepts[i].desc = inp.value;
        });
      };
      modal.body.addEventListener('input', (e) => {
        if (e.target.classList.contains('concept-name')) concepts[Number(e.target.dataset.name)].name = e.target.value;
        if (e.target.classList.contains('concept-desc')) concepts[Number(e.target.dataset.desc)].desc = e.target.value;
      });
      modal.body.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove-concept]');
        if (rm) {
          syncConcepts();
          concepts.splice(Number(rm.dataset.removeConcept), 1);
          modal.body.querySelector('#concept-list').innerHTML = conceptRows();
          return;
        }
        if (e.target.id === 'add-concept') {
          syncConcepts();
          if (concepts.length >= 4) return;
          concepts.push({ name: '', desc: '' });
          modal.body.querySelector('#concept-list').innerHTML = conceptRows();
          e.target.disabled = concepts.length >= 4;
          return;
        }
        if (e.target.closest('#gen-mnemonic')) {
          syncConcepts();
          const a = (concepts[0] && concepts[0].name) || '';
          const b = (concepts[1] && concepts[1].name) || '';
          if (!a || !b) return toast('请先填写前两个概念的名称', 'warn');
          const btn = e.target.closest('#gen-mnemonic');
          btn.disabled = true;
          btn.textContent = '生成中…';
          AI.makeMnemonic(a, b, $('#cf-diff').value, $('#cf-pitfalls').value)
            .then((res) => {
              if (res.text) $('#cf-mnemonic').value = res.text;
              if (res.warning) toast('AI 不可用，已使用本地口诀模板', 'warn');
              else toast(res.mode === 'ai' ? 'AI 口诀已生成' : '已生成口诀', 'success');
            })
            .catch((err) => toast(err.message, 'error'))
            .finally(() => {
              btn.disabled = false;
              btn.innerHTML = `${icon('sparkles')}AI 生成`;
            });
        }
      });
      modal.footer.querySelector('[data-act=cancel]').addEventListener('click', () => modal.close());
      modal.footer.querySelector('[data-act=save]').addEventListener('click', () => {
        syncConcepts();
        const cleaned = concepts.filter((x) => String(x.name || '').trim());
        if (cleaned.length < 2) return toast('至少填写两个概念的名称', 'warn');
        const diff = $('#cf-diff').value.trim();
        if (!diff) return toast('请填写核心区别', 'warn');
        const row = {
          id: c.id,
          subject: $('#cf-subject').value.trim() || '未分类',
          concepts: cleaned.map((x) => ({ name: x.name.trim(), desc: String(x.desc || '').trim() })),
          difference: diff,
          mnemonic: $('#cf-mnemonic').value.trim(),
          pitfalls: $('#cf-pitfalls').value.trim(),
          source: $('#cf-source').value.trim(),
          mastered: isNew ? false : !!c.mastered
        };
        Store.put('confusion_pairs', row);
        modal.close();
        toast(isNew ? '已新增对比' : '已更新对比', 'success');
        this.renderConfusions();
        App.refreshBadges();
      });
    },

    /* --------------------------- 混淆点自测 --------------------------- */

    openTest(specific) {
      let pool;
      if (specific && specific.length) pool = specific.slice();
      else {
        const all = Store.all('confusion_pairs');
        pool = all.filter((c) => !c.mastered);
        if (!pool.length) pool = all.slice();
      }
      pool = pool.filter((c) => (c.concepts || []).filter((x) => x.name && x.desc).length >= 2);
      if (!pool.length) {
        toast('先给至少一组概念补充“描述”，才能做自测', 'warn');
        return;
      }
      this.test = {
        pool,
        round: 0,
        total: Math.min(8, pool.length * 2),
        correct: 0,
        current: null,
        answered: false,
        modal: null
      };
      this.testModal = UI.openModal({
        title: '混淆点自测',
        wide: true,
        bodyHTML: '',
        onClose: () => {
          this.test = null;
          this.renderConfusions();
        }
      });
      this.nextTest();
    },

    nextTest() {
      const t = this.test;
      const modal = this.testModal;
      if (!t || !modal) return;
      if (t.round >= t.total) {
        modal.body.innerHTML = `<div class="review-done">
          <div class="done-badge">${icon('target')}</div>
          <h3>自测完成</h3>
          <p>共 ${t.total} 题，答对 ${t.correct} 题，正确率 ${Math.round((t.correct / t.total) * 100)}%。</p>
          <p class="muted">没分清的概念，回去再看一遍“核心区别”和“口诀”。</p>
        </div>`;
        modal.footer.innerHTML = `<button type="button" class="btn primary" data-tact="close">完成</button>`;
        modal.footer.querySelector('[data-tact=close]').addEventListener('click', () => modal.close());
        return;
      }
      const group = t.pool[Math.floor(Math.random() * t.pool.length)];
      const concepts = group.concepts.filter((x) => x.name && x.desc);
      const answerIdx = Math.floor(Math.random() * concepts.length);
      const answer = concepts[answerIdx];
      const options = CORE.shuffle(concepts.map((c, i) => ({ name: c.name, ok: i === answerIdx })),
        CORE.mulberry32(Date.now() + t.round));
      t.current = { group, answer, options, answered: false };
      t.round++;
      modal.body.innerHTML = `<div class="review-head">
          <span class="badge blue">第 ${t.round} / ${t.total} 题</span>
          <span class="badge subtle">${escapeHtml(group.subject || '未分类')}</span>
          <span class="muted small">答对 ${t.correct}</span>
        </div>
        <p class="test-prompt">下面这段描述，说的是哪个概念？</p>
        <blockquote class="test-desc">${escapeHtml(answer.desc)}</blockquote>
        <div class="test-options">${options
          .map(
            (o, i) =>
              `<button type="button" class="test-option" data-topt="${i}"><span>${LETTERS[i]}</span>${escapeHtml(o.name)}</button>`
          )
          .join('')}</div>
        <div id="test-feedback"></div>`;
      modal.footer.innerHTML = `<button type="button" class="btn ghost" data-tact="close">退出</button>
        <button type="button" class="btn primary" data-tact="next" hidden>下一题${icon('chevron-right')}</button>`;
      modal.footer.querySelector('[data-tact=close]').addEventListener('click', () => modal.close());
      const nextBtn = modal.footer.querySelector('[data-tact=next]');
      nextBtn.addEventListener('click', () => this.nextTest());
      modal.body.querySelectorAll('[data-topt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (t.current.answered) return;
          t.current.answered = true;
          const chosen = options[Number(btn.dataset.topt)];
          const ok = chosen.ok;
          if (ok) t.correct++;
          App.record({
            type: 'confusion_test',
            knowledge_point: group.concepts.map((x) => x.name).join(' / '),
            correct: ok ? 1 : 0,
            total: 1,
            question_type: 'confusion'
          });
          modal.body.querySelectorAll('[data-topt]').forEach((b, i) => {
            b.disabled = true;
            if (options[i].ok) b.classList.add('correct');
            else if (i === Number(btn.dataset.topt)) b.classList.add('wrong');
          });
          const fb = modal.body.querySelector('#test-feedback');
          fb.innerHTML = `<div class="review-feedback ${ok ? 'ok' : 'bad'}">
            <strong>${ok ? '答对了！' : '分错了～'}</strong>
            <p><span class="ans-label">核心区别</span>${escapeHtml(group.difference || '')}</p>
            ${group.mnemonic ? `<p><span class="ans-label">口诀</span>${escapeHtml(group.mnemonic)}</p>` : ''}
            ${group.pitfalls ? `<p><span class="ans-label">易错点</span>${escapeHtml(group.pitfalls)}</p>` : ''}
            <button type="button" class="btn ghost sm" data-tact="master">${icon('check')}标记这组「已分清」</button>
          </div>`;
          fb.querySelector('[data-tact=master]').addEventListener('click', (ev) => {
            Store.put('confusion_pairs', { id: group.id, mastered: true });
            App.refreshBadges();
            ev.target.closest('.review-feedback').querySelector('[data-tact=master]').textContent = '已标记';
            toast('已标记为分清', 'success');
          });
          nextBtn.hidden = false;
          nextBtn.focus();
        });
      });
    },

    exportConfusions() {
      const rows = Store.all('confusion_pairs');
      if (!rows.length) return toast('还没有易混淆知识点可以导出', 'info');
      const md = CORE.exportConfusionsMarkdown(rows);
      UI.download(`易混淆知识点-${CORE.formatDate(new Date())}.md`, md, 'text/markdown;charset=utf-8');
      toast('已导出 Markdown 文件', 'success');
    }
  };

  window.SNStudy = Study;

  App.register('mistakes', {
    title: '易错题',
    show() {
      Study.showMistakes();
    }
  });
  App.register('confusions', {
    title: '易混淆',
    show() {
      Study.showConfusions();
    }
  });

  Study.init();
})();
