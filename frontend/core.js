/* =========================================================================
 * core.js —— 学习笔记本的纯逻辑层
 * -------------------------------------------------------------------------
 * 这里只放与界面无关的逻辑，方便在 Node 里做单元测试：
 *   1. 文本切分 / 中文分词 / 资料检索（离线问答的“证据召回”）
 *   2. 离线出题：单选、多选、判断、填空、名词解释、简答、论述
 *   3. 判分（选择/判断/填空自动判分，主观题返回 null 交给手动标记）
 *   4. 间隔重复（1→2→4→7→15→30 天）
 *   5. 学习统计、薄弱知识点、连续学习天数
 *   6. 错题本 / 易混淆知识点的 Markdown 导出
 *
 * 约定：所有日期字段使用 ISO 字符串（UTC），展示时再转本地时间。
 * ====================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SNCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ------------------------------ 常量 ------------------------------ */

  // 间隔重复的天数序列（对应掌握程度逐级放宽）
  const INTERVALS = [1, 2, 4, 7, 15, 30];

  // 题型 → 中文名称 / 默认分值
  const TYPE_LABEL = {
    single: '单选题',
    multiple: '多选题',
    judge: '判断题',
    fill: '填空题',
    term: '名词解释',
    short: '简答题',
    essay: '论述题'
  };
  const TYPE_POINTS = { single: 2, multiple: 3, judge: 1, fill: 2, term: 4, short: 6, essay: 10 };
  const OBJECTIVE_TYPES = ['single', 'multiple', 'judge', 'fill'];
  const SUBJECTIVE_TYPES = ['term', 'short', 'essay'];

  // 抽取定义时要忽略的“伪术语”
  const GENERIC_TERMS = new Set([
    '注意', '提示', '说明', '例如', '比如', '参考', '来源', '目录', '内容', '小结', '总结',
    '习题', '答案', '解析', '方法', '步骤', '特点', '作用', '意义', '概念', '定义', '例',
    '解', '分析', '拓展', '补充', '要点', '重点', '难点', '考点', '引言', '前言', '结论',
    '问题', '思考', '练习', '作业', '原文', '注释', '备注', '本章', '本节', '导读', '目标',
    '要求', '知识', '知识点', '示例', '例子', '公式', '原理', '性质', '分类', '应用', '影响'
  ]);

  let __counter = 0;

  /* ---------------------------- 基础工具 ---------------------------- */

  /** 生成一个短小的唯一 id */
  function uid(prefix) {
    __counter = (__counter + 1) % 1e6;
    const t = Date.now().toString(36);
    const r = Math.random().toString(36).slice(2, 8);
    return `${prefix || 'id'}_${t}${__counter.toString(36)}${r}`;
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function toDate(v) {
    if (v instanceof Date) return v;
    const d = new Date(v == null ? Date.now() : v);
    return isNaN(d.getTime()) ? new Date() : d;
  }

  /** 补零 */
  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** YYYY-MM-DD（本地时区） */
  function formatDate(v) {
    const d = toDate(v);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** YYYY-MM-DD HH:mm（本地时区） */
  function formatDateTime(v) {
    const d = toDate(v);
    return `${formatDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /** 今天 / 昨天 / 日期 */
  function friendlyDate(v) {
    const d = toDate(v);
    const today = startOfDay(new Date());
    const target = startOfDay(d);
    const diff = Math.round((today - target) / 86400000);
    if (diff === 0) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (diff === 1) return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (diff < 7 && diff > 0) return `${diff} 天前`;
    return formatDate(d);
  }

  function startOfDay(v) {
    const d = toDate(v);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function addDays(v, days) {
    const d = new Date(toDate(v).getTime());
    d.setDate(d.getDate() + days);
    return d;
  }

  function daysBetween(a, b) {
    return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
  }

  /** 截断文本，保留省略号 */
  function truncate(str, max) {
    const s = String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    return s.slice(0, Math.max(1, max - 1)) + '…';
  }

  /** 去掉换行，压成一行（导出 Markdown 时用） */
  function oneLine(str, max) {
    let s = String(str == null ? '' : str).replace(/\s*\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (max) s = truncate(s, max);
    return s;
  }

  function uniq(arr) {
    return Array.from(new Set(arr));
  }

  function groupBy(arr, keyFn) {
    const map = new Map();
    for (const item of arr) {
      const k = keyFn(item);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(item);
    }
    return map;
  }

  /** 伪随机数生成器（同一个 seed 得到同一套题，便于测试与复现） */
  function mulberry32(seed) {
    let a = Number(seed) >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomInt(rng, min, max) {
    return Math.floor(rng() * (max - min + 1)) + min;
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor((rng ? rng() : Math.random()) * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function pick(arr, rng) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor((rng ? rng() : Math.random()) * arr.length)];
  }

  /* --------------------------- 文本处理 --------------------------- */

  const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

  /**
   * 轻量中文分词：中文取二元组（bigram），英文/数字取整词。
   * 对“光合作用”这类术语，bigram 能稳定命中，不需要额外词典。
   */
  function tokenize(text) {
    const s = String(text == null ? '' : text).toLowerCase();
    const out = [];
    const re = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|[a-z0-9]+/g;
    let m;
    while ((m = re.exec(s))) {
      const w = m[0];
      if (/^[a-z0-9]/.test(w)) {
        if (w.length >= 2) out.push(w);
        continue;
      }
      if (w.length === 1) {
        out.push(w);
        continue;
      }
      for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
      if (w.length <= 3) out.push(w);
    }
    return out;
  }

  /** 把连续文本切成句子，保留 Markdown 标题/列表项的信息 */
  function splitSentences(text) {
    const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    const out = [];
    for (const rawLine of src.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#{1,6}\s+/.test(line)) {
        out.push(line);
        continue;
      }
      if (/^([-*•]|\d+[.、)])\s+/.test(line)) {
        const body = line.replace(/^([-*•]|\d+[.、)])\s+/, '');
        for (const part of body.split(/(?<=[。！？!?；;])\s*/)) {
          if (part.trim()) out.push(part.trim());
        }
        continue;
      }
      for (const part of line.split(/(?<=[。！？!?；;])\s*/)) {
        if (part.trim()) out.push(part.trim());
      }
    }
    return out;
  }

  /** 按 Markdown 标题切分章节；没有标题时整篇作为一节 */
  function splitSections(text) {
    const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    const sections = [];
    let cur = { heading: '', level: 0, lines: [] };
    for (const line of src.split('\n')) {
      const m = line.match(/^(#{1,6})\s+(.*)$/);
      if (m) {
        if (cur.heading || cur.lines.join('').trim()) sections.push(cur);
        cur = { heading: m[2].trim(), level: m[1].length, lines: [] };
      } else {
        cur.lines.push(line);
      }
    }
    if (cur.heading || cur.lines.join('').trim()) sections.push(cur);
    return sections.map((s) => ({
      heading: s.heading,
      level: s.level,
      body: s.lines.join('\n').trim()
    }));
  }

  /** 长文本切块，供检索使用 */
  function chunkText(text, opts) {
    const size = (opts && opts.size) || 480;
    const overlap = (opts && opts.overlap) || 60;
    const clean = String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!clean) return [];
    const paras = clean.split(/\n{2,}/);
    const chunks = [];
    let buf = '';
    const flush = () => {
      const t = buf.trim();
      if (t) chunks.push(t);
      buf = '';
    };
    for (const raw of paras) {
      const p = raw.trim();
      if (!p) continue;
      if (!buf) {
        buf = p;
        continue;
      }
      if (buf.length + p.length + 2 <= size) {
        buf += '\n\n' + p;
        continue;
      }
      flush();
      if (p.length <= size) {
        buf = p;
        continue;
      }
      let cur = '';
      for (const s of splitSentences(p)) {
        if (cur && cur.length + s.length > size) {
          chunks.push(cur.trim());
          cur = cur.slice(Math.max(0, cur.length - overlap)) + s;
        } else {
          cur += s;
        }
      }
      buf = cur;
    }
    flush();
    return chunks.slice(0, 500);
  }

  /** 为检索建立倒排统计（tf / idf） */
  function buildIndex(chunks) {
    const docs = (chunks || []).map((c, i) => {
      const text = typeof c === 'string' ? c : c.text || '';
      const tokens = tokenize(text);
      const tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
      return Object.assign({}, typeof c === 'string' ? { text } : c, { _i: i, text, tokens, tf });
    });
    const df = new Map();
    for (const d of docs) {
      for (const t of new Set(d.tokens)) df.set(t, (df.get(t) || 0) + 1);
    }
    const N = docs.length || 1;
    const idf = new Map();
    df.forEach((v, k) => idf.set(k, Math.log(1 + N / (1 + v))));
    return { docs, idf, N };
  }

  /** 从文本里截一小段作为证据摘要 */
  function makeSnippet(text, tokens, max) {
    const src = String(text || '').replace(/\s+/g, ' ').trim();
    const lower = src.toLowerCase();
    let pos = -1;
    for (const t of tokens) {
      const p = lower.indexOf(t);
      if (p >= 0 && (pos < 0 || p < pos)) pos = p;
    }
    if (pos < 0) pos = 0;
    const limit = max || 110;
    const start = Math.max(0, pos - 40);
    const end = Math.min(src.length, pos + limit);
    return (start > 0 ? '…' : '') + src.slice(start, end).trim() + (end < src.length ? '…' : '');
  }

  /**
   * 检索最相关的资料块。
   * 评分 = 查询词的“加权覆盖率”，再对超长块做轻微惩罚。
   */
  function retrieve(query, index, opts) {
    const options = opts || {};
    const k = options.k || 6;
    const minScore = options.minScore == null ? 0.12 : options.minScore;
    const idx = Array.isArray(index) ? buildIndex(index) : index;
    if (!idx || !idx.docs || !idx.docs.length) return [];
    const qTokens = uniq(tokenize(query));
    if (!qTokens.length) return [];
    const totalIdf = qTokens.reduce((s, t) => s + (idx.idf.get(t) || 0), 0) || 1;
    const lowerQuery = String(query || '').toLowerCase().replace(/\s+/g, '');
    const results = [];
    for (const d of idx.docs) {
      let matched = 0;
      let score = 0;
      for (const t of qTokens) {
        const tf = d.tf.get(t) || 0;
        if (tf > 0) {
          matched++;
          score += (idx.idf.get(t) || 0) * Math.min(tf, 3);
        }
      }
      if (!matched) continue;
      let finalScore = score / totalIdf;
      // 长块轻微降权，避免“什么都沾一点”的长文占优
      finalScore = finalScore / (0.75 + 0.25 * Math.min(d.tokens.length, 600) / 120);
      // 查询短语完整出现时给奖励
      const compact = d.text.toLowerCase().replace(/\s+/g, '');
      if (lowerQuery.length >= 4 && compact.includes(lowerQuery)) finalScore += 0.18;
      if (finalScore < minScore) continue;
      results.push(
        Object.assign({}, d, {
          score: Math.round(finalScore * 1000) / 1000,
          matched,
          snippet: makeSnippet(d.text, qTokens, 120)
        })
      );
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, k);
  }

  /** 计算一个句子与问题的相关度（用于抽取式回答） */
  function sentenceScore(question, sentence) {
    const q = uniq(tokenize(question));
    if (!q.length) return 0;
    const s = new Set(tokenize(sentence));
    let hit = 0;
    for (const t of q) if (s.has(t)) hit++;
    return hit / q.length;
  }

  /* ------------------------- 术语与定义抽取 ------------------------- */

  function cleanTerm(term) {
    return String(term == null ? '' : term)
      .replace(/^[\s\-*•·\d.、)）(（【[\]"'“”‘’]+/, '')
      .replace(/[\s"'“”‘’】\])）:：,，。.]+$/, '')
      .replace(/^(所谓|其中|因此|所以|但是|而且|并且|此外|同时)+/, '')
      .trim();
  }

  function cleanDefinition(def) {
    let s = String(def == null ? '' : def)
      .replace(/^\s*[：:—-]+\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length > 200) s = truncate(s, 200);
    return s;
  }

  /**
   * 从资料中抽取“术语：定义”对。
   * 依次尝试加粗术语、行首术语、行内定义句式三种模式。
   */
  function extractDefinitions(text) {
    const src = String(text == null ? '' : text);
    const defs = [];
    const seen = new Set();
    const add = (term, def, section) => {
      term = cleanTerm(term);
      def = cleanDefinition(def);
      if (!term || !def) return;
      if (term.length < 2 || term.length > 24) return;
      if (def.length < 6 || def.length > 200) return;
      if (GENERIC_TERMS.has(term)) return;
      if (!CJK_RE.test(term) && !/[A-Za-z]{2,}/.test(term)) return;
      if (seen.has(term)) return;
      seen.add(term);
      defs.push({ term, def, section: section || '' });
    };
    const sections = splitSections(src);
    for (const sec of sections) {
      const body = sec.body;
      // 1) **术语**：定义
      for (const m of body.matchAll(/\*\*([^*\n]{2,24})\*\*\s*[：:—-]+\s*([^\n]{4,200})/g)) {
        add(m[1], m[2], sec.heading);
      }
      // 2) 行首（含列表）术语：定义
      for (const m of body.matchAll(/(?:^|\n)[ \t]*(?:[-*•]\s*)?([^\s：:\n][^：:\n]{1,22})[：:][ \t]*([^\n]{6,200})/g)) {
        add(m[1], m[2], sec.heading);
      }
      // 3) 行内“X 是指 / 指的是 / 定义为 …”
      for (const m of body.matchAll(/([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9（）()·\- ]{1,18}?)(?:是指|指的是|定义为|称为|是一种|是一个|就是)([^。；;\n]{6,150})/g)) {
        add(m[1], m[2], sec.heading);
      }
    }
    // 4) 以标题作为概念：当正文第一句就在解释这个标题时（如“有氧呼吸的主要场所是……”）
    for (const sec of sections) {
      if (!sec.heading) continue;
      const term = cleanTerm(sec.heading);
      if (!term || term.length < 2 || term.length > 24 || seen.has(term) || GENERIC_TERMS.has(term)) continue;
      const first = splitSentences(sec.body)[0] || '';
      if (!first || !first.includes(term)) continue;
      add(term, first, sec.heading);
    }
    return defs;
  }

  /** 从若干句子中挑“关键句”：术语多、信息密度高的优先 */
  function keySentences(text, limit) {
    const max = limit || 5;
    const sents = splitSentences(text).filter(
      (s) => s.length >= 12 && s.length <= 220 && !/^#{1,6}\s+/.test(s)
    );
    if (!sents.length) return [];
    const terms = extractDefinitions(text).map((d) => d.term);
    const scored = sents.map((s, i) => {
      let score = 0;
      for (const t of terms) if (s.includes(t)) score += 2;
      score += Math.min(s.length, 100) / 100;
      if (i < 3) score += 0.6;
      return { s, i, score };
    });
    scored.sort((a, b) => b.score - a.score || a.i - b.i);
    const picked = [];
    for (const item of scored) {
      if (picked.some((p) => p.s === item.s)) continue;
      picked.push(item);
      if (picked.length >= max) break;
    }
    picked.sort((a, b) => a.i - b.i);
    return picked.map((p) => p.s);
  }

  /* --------------------------- 答案归一化 --------------------------- */

  /**
   * 归一化答案：全角转半角、去大小写、去空白、去标点符号、去“答：”前缀。
   * 这样“光合作用。”与“ 光合作用 ”会被视为同一个答案。
   */
  function normalizeAnswer(value) {
    let s = String(value == null ? '' : value);
    try {
      s = s.normalize('NFKC');
    } catch (e) {
      /* 老环境忽略 */
    }
    s = s
      .toLowerCase()
      .replace(/^[\s]*[（(【\[]?\s*(我的)?(答案|作答|答)\s*[】\])）]?\s*[：:]\s*/, '')
      .replace(/[\p{P}\p{S}\s]/gu, '');
    return s;
  }

  /** 判断填空/简答的关键词是否命中（支持用 | 或 / 分隔多个可接受答案） */
  function answerMatches(input, correct) {
    const got = normalizeAnswer(input);
    if (!got) return false;
    const list = Array.isArray(correct)
      ? correct
      : String(correct == null ? '' : correct).split(/[|｜]/);
    return list.some((item) => {
      const target = normalizeAnswer(item);
      if (!target) return false;
      return got === target;
    });
  }

  /* --------------------------- 判分逻辑 --------------------------- */

  /**
   * 判定一道题的作答。
   * 返回 { auto, correct, expected }，主观题的 auto=false、correct=null。
   */
  function gradeQuestion(question, response) {
    if (!question) return { auto: false, correct: null, expected: '' };
    const expected = question.answer;
    if (question.type === 'single' || question.type === 'judge') {
      const correct = Number(response) === Number(expected);
      return {
        auto: true,
        correct,
        expected: question.options && question.options[Number(expected)] != null
          ? question.options[Number(expected)]
          : String(expected)
      };
    }
    if (question.type === 'multiple') {
      const got = Array.isArray(response) ? uniq(response.map(Number)).sort((a, b) => a - b) : [];
      const want = Array.isArray(expected) ? expected.map(Number).sort((a, b) => a - b) : [];
      const correct = got.length === want.length && got.every((v, i) => v === want[i]);
      const names = want.map((i) => (question.options ? question.options[i] : i)).join('；');
      return { auto: true, correct, expected: names };
    }
    if (question.type === 'fill') {
      const acceptable = [expected].concat(question.acceptable || []);
      const correct = acceptable.some((a) => answerMatches(response, a));
      return { auto: true, correct, expected: String(expected) };
    }
    return { auto: false, correct: null, expected: question.answer || '' };
  }

  /* ------------------------- 间隔重复 ------------------------- */

  /** 判断错题是否到期（未掌握的一律视为需要复习） */
  function isDue(mistake, now) {
    if (!mistake) return false;
    if (!mistake.mastered) return true;
    if (!mistake.next_review_at) return true;
    return toDate(mistake.next_review_at).getTime() <= toDate(now || new Date()).getTime();
  }

  /**
   * 根据本次复习结果计算错题的新状态（不修改原对象）。
   * 答对：间隔 1→2→4→7→15→30 天逐步拉长，标记已掌握；
   * 答错：回到第 0 阶段，立即重新进入复习队列。
   */
  function reviewMistake(mistake, isCorrect, opts) {
    const intervals = (opts && opts.intervals) || INTERVALS;
    const now = (opts && opts.now) || new Date();
    const m = mistake || {};
    const stage = Math.max(0, Math.min(Number(m.stage) || 0, intervals.length - 1));
    let patch;
    if (isCorrect) {
      const days = intervals[Math.min(stage, intervals.length - 1)];
      patch = {
        stage: Math.min(stage + 1, intervals.length - 1),
        interval_days: days,
        mastered: true,
        correct_streak: (Number(m.correct_streak) || 0) + 1,
        next_review_at: addDays(now, days).toISOString()
      };
    } else {
      patch = {
        stage: 0,
        interval_days: 0,
        mastered: false,
        correct_streak: 0,
        next_review_at: new Date(now).toISOString()
      };
    }
    patch.review_count = (Number(m.review_count) || 0) + 1;
    patch.last_review_at = new Date(now).toISOString();
    patch.updated_at = new Date(now).toISOString();
    return patch;
  }

  /** 错题状态文案 */
  function mistakeStatus(mistake, now) {
    if (!mistake.mastered) return { key: 'pending', label: '待复习' };
    if (isDue(mistake, now)) return { key: 'due', label: '到期复习' };
    return { key: 'mastered', label: '已掌握' };
  }

  /** 按复习优先级排序：未掌握优先，其次到期时间早的优先 */
  function sortForReview(mistakes, now) {
    return (mistakes || []).slice().sort((a, b) => {
      const am = a.mastered ? 1 : 0;
      const bm = b.mastered ? 1 : 0;
      if (am !== bm) return am - bm;
      return String(a.next_review_at || '').localeCompare(String(b.next_review_at || ''));
    });
  }

  /* --------------------------- 学习工具生成 --------------------------- */

  /** 构建思维导图：标题层级 + 每节的核心概念 + 要点 + 易错提醒 */
  function buildMindMap(input) {
    const opts = typeof input === 'string' ? { text: input } : input || {};
    const text = String(opts.text || '');
    const title = opts.title || '学习资料';
    const root = { title, children: [] };
    const sections = splitSections(text).filter((s) => s.heading || s.body.trim());
    const headings = sections.filter((s) => s.heading);
    const defs = extractDefinitions(text);
    const usedTerms = new Set();

    const termChildren = (list, limit) =>
      list.slice(0, limit || 6).map((d) => ({
        title: d.term,
        detail: truncate(d.def, 110),
        kind: 'term',
        children: []
      }));

    const pointChildren = (list, limit, kind) =>
      list.slice(0, limit || 4).map((s) => ({
        title: truncate(s, 72),
        kind: kind || 'point',
        children: []
      }));

    const reminderSentences = (body) =>
      splitSentences(body).filter(
        (s) =>
          s.length >= 10 &&
          s.length <= 160 &&
          /注意|易错|区别|关键|重点|难点|因此|所以|但是|然而|必须|不能/.test(s)
      );

    if (headings.length >= 1) {
      const stack = [{ level: 0, node: root }];
      for (const sec of sections) {
        if (!sec.heading) {
          // 开头的引言：挂到根节点
          const intro = keySentences(sec.body, 2);
          if (intro.length) {
            root.children.push({
              title: '概述',
              kind: 'group',
              children: pointChildren(intro, 2)
            });
          }
          continue;
        }
        const node = { title: sec.heading, kind: 'section', children: [] };
        while (stack.length > 1 && stack[stack.length - 1].level >= sec.level) stack.pop();
        stack[stack.length - 1].node.children.push(node);
        stack.push({ level: sec.level, node });

        const ownDefs = defs.filter((d) => d.section === sec.heading && !usedTerms.has(d.term));
        ownDefs.forEach((d) => usedTerms.add(d.term));
        if (ownDefs.length) {
          node.children.push({
            title: `核心概念（${ownDefs.length}）`,
            kind: 'group',
            children: termChildren(ownDefs, 8)
          });
        }
        const ownDefTexts = ownDefs.map((d) => d.def);
        const points = keySentences(sec.body, 4).filter((p) => !isRedundantPoint(p, ownDefTexts));
        if (points.length) {
          node.children.push({
            title: `要点（${points.length}）`,
            kind: 'group',
            children: pointChildren(points, 4)
          });
        }
        const reminders = reminderSentences(sec.body).filter(
          (r) => !points.includes(r) && !isRedundantPoint(r, ownDefTexts)
        );
        if (reminders.length) {
          node.children.push({
            title: `提醒（${Math.min(reminders.length, 2)}）`,
            kind: 'group',
            children: pointChildren(reminders, 2, 'warn')
          });
        }
        if (!node.children.length && sec.body.trim()) {
          const first = splitSentences(sec.body)[0];
          if (first) node.children.push({ title: truncate(first, 72), kind: 'point', children: [] });
        }
      }
      // 没有归到章节里的术语，补一个“其他概念”分支
      const rest = defs.filter((d) => !usedTerms.has(d.term));
      if (rest.length && !root.children.some((c) => c.kind === 'section')) {
        root.children.push({
          title: `核心概念（${rest.length}）`,
          kind: 'group',
          children: termChildren(rest, 8)
        });
      }
    } else {
      // 没有 Markdown 标题：按“概念 / 要点 / 提醒”聚类
      if (defs.length) {
        root.children.push({
          title: `核心概念（${defs.length}）`,
          kind: 'group',
          children: termChildren(defs, 10)
        });
      }
      const points = keySentences(text, 8).filter((p) =>
        !isRedundantPoint(p, defs.map((d) => d.def))
      );
      if (points.length) {
        root.children.push({
          title: `关键要点（${points.length}）`,
          kind: 'group',
          children: pointChildren(points, 8)
        });
      }
      const reminders = reminderSentences(text).filter((r) => !points.includes(r));
      if (reminders.length) {
        root.children.push({
          title: `易错提醒（${Math.min(reminders.length, 3)}）`,
          kind: 'group',
          children: pointChildren(reminders, 3, 'warn')
        });
      }
      if (!root.children.length) {
        const paras = String(text).split(/\n{2,}/).filter((p) => p.trim());
        root.children = paras.slice(0, 8).map((p) => ({
          title: truncate(p, 60),
          kind: 'point',
          children: []
        }));
      }
    }
    // 资料只有一个一级标题且与资料名重复时，去掉这一层冗余
    if (root.children.length === 1) {
      const only = root.children[0];
      if (
        only.kind === 'section' &&
        only.children &&
        only.children.length &&
        (String(title).includes(only.title) || only.title.includes(String(title)))
      ) {
        root.children = only.children;
      }
    }
    return root;
  }

  /** 生成背诵抽认卡：正面术语/挖空，背面定义/答案 */
  function buildFlashcards(text, limit) {
    const max = limit || 20;
    const defs = extractDefinitions(text);
    const cards = [];
    const seen = new Set();
    for (const d of defs) {
      if (cards.length >= max) break;
      const key = d.term;
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push({
        front: `${d.term} 是什么？`,
        back: d.def,
        term: d.term,
        hint: d.section || '',
        type: 'term'
      });
    }
    if (cards.length < max) {
      for (const s of keySentences(text, max * 3)) {
        if (cards.length >= max) break;
        const term = defs.map((d) => d.term).find((t) => s.includes(t) && t.length >= 2);
        if (!term) continue;
        const blanked = s.replace(term, '____');
        if (seen.has(blanked)) continue;
        seen.add(blanked);
        cards.push({
          front: `填空：${blanked}`,
          back: term,
          term,
          hint: '来自资料原文',
          type: 'cloze'
        });
      }
    }
    return cards;
  }

  /** 去掉空白与标点，用于判断“要点”是否只是复述了术语定义 */
  function compactText(value) {
    return String(value == null ? '' : value).replace(/[\p{P}\p{S}\s]/gu, '');
  }

  /** 要点是否与某个定义重复（互相包含） */
  function isRedundantPoint(point, defs) {
    const p = compactText(point);
    if (!p) return true;
    return (defs || []).some((d) => {
      const c = compactText(d);
      if (!c || c.length < 6) return false;
      return p.includes(c) || c.includes(p);
    });
  }

  /** 章节总结：按章节整理「核心概念 + 要点 + 易错提醒」，可导出 Markdown */
  function summarize(text, opts) {
    const o = opts || {};
    const maxSections = o.maxSections || 20;
    const maxPoints = o.maxPoints || 5;
    const src = String(text || '');
    const defs = extractDefinitions(src);
    const sections = splitSections(src);
    const usedTerms = new Set();
    const result = [];

    const reminderSentences = (body) =>
      splitSentences(body).filter(
        (s) =>
          s.length >= 10 &&
          s.length <= 180 &&
          /注意|易错|区别|关键|重点|难点|因此|所以|但是|然而|必须|不能/.test(s)
      );

    const addSection = (title, body) => {
      if (!String(body || '').trim()) return;
      const ownDefs = defs.filter((d) => d.section === title && !usedTerms.has(d.term));
      ownDefs.forEach((d) => usedTerms.add(d.term));
      const ownDefTexts = ownDefs.map((d) => d.def);
      const points = keySentences(body, maxPoints).filter(
        (p) => !isRedundantPoint(p, ownDefTexts)
      );
      const reminders = reminderSentences(body)
        .filter((r) => !points.includes(r) && !isRedundantPoint(r, ownDefTexts))
        .slice(0, 2);
      if (!ownDefs.length && !points.length && !reminders.length) return;
      result.push({
        title: title || '概述',
        terms: ownDefs.map((d) => ({ term: d.term, def: d.def })),
        points,
        reminders
      });
    };

    const hasHeading = sections.some((s) => s.heading);
    if (hasHeading) {
      for (const sec of sections) {
        if (sec.heading) addSection(sec.heading, sec.body);
        else addSection('概述', sec.body);
      }
    } else {
      addSection('全文概要', src);
    }

    // 没有归入章节的术语（例如写在标题之前的定义）并入“概述 / 全文概要”
    const rest = defs.filter((d) => !usedTerms.has(d.term));
    if (rest.length) {
      const intro = result.find((s) => s.title === '概述' || s.title === '全文概要');
      if (intro) {
        for (const d of rest.slice(0, 10)) {
          intro.terms.push({ term: d.term, def: d.def });
          usedTerms.add(d.term);
        }
      } else {
        result.push({
          title: '补充概念',
          terms: rest.slice(0, 10).map((d) => ({ term: d.term, def: d.def })),
          points: [],
          reminders: []
        });
      }
    }

    const finalSections = result.slice(0, maxSections);
    const flat = [];
    for (const sec of finalSections) {
      flat.push(sec.title);
      for (const t of sec.terms) flat.push(`${t.term}：${t.def}`);
      for (const p of sec.points) flat.push(p);
      for (const r of sec.reminders) flat.push(r);
    }

    const lines = [];
    lines.push(`# ${o.title || '章节总结'}`);
    lines.push('');
    const termCount = finalSections.reduce((s, x) => s + x.terms.length, 0);
    const pointCount = finalSections.reduce((s, x) => s + x.points.length, 0);
    lines.push(`> 共 ${finalSections.length} 个章节 · ${termCount} 个核心概念 · ${pointCount} 条要点`);
    lines.push('');
    finalSections.forEach((sec, i) => {
      lines.push(`## ${i + 1}. ${sec.title}`);
      lines.push('');
      if (sec.terms.length) {
        lines.push('### 核心概念');
        for (const t of sec.terms) lines.push(`- **${t.term}**：${t.def}`);
        lines.push('');
      }
      if (sec.points.length) {
        lines.push('### 要点');
        sec.points.forEach((p, j) => lines.push(`${j + 1}. ${p}`));
        lines.push('');
      }
      if (sec.reminders.length) {
        lines.push('### 易错提醒');
        for (const r of sec.reminders) lines.push(`- ${r}`);
        lines.push('');
      }
    });
    return {
      sections: finalSections,
      points: flat,
      text: lines.join('\n').trim() + '\n',
      stats: {
        sections: finalSections.length,
        terms: termCount,
        points: pointCount
      }
    };
  }

  /* ----------------------------- 出题 ----------------------------- */

  function typeLabel(type) {
    return TYPE_LABEL[type] || '题目';
  }

  function pointsFor(type) {
    return TYPE_POINTS[type] || 2;
  }

  /** 把资料按知识点（标题）过滤，返回只含指定章节的文本 */
  function filterByKnowledgePoints(text, points) {
    if (!Array.isArray(points) || !points.length) return text;
    const sections = splitSections(text);
    const chosen = sections.filter(
      (s) => s.heading && points.some((p) => s.heading.includes(p) || String(p).includes(s.heading))
    );
    if (!chosen.length) return text;
    return chosen.map((s) => `## ${s.heading}\n${s.body}`).join('\n\n');
  }

  function collectPools(text) {
    const defs = extractDefinitions(text);
    const sections = splitSections(text).filter(
      (s) => s.heading || s.body.trim().length >= 20
    );
    const sentences = [];
    for (const s of splitSentences(text)) {
      let t = s.replace(/^#{1,6}\s+/, '').trim();
      // “术语：定义”这类列表句，去掉开头的术语标签，只保留定义本身，
      // 这样判断题/多选题改错时不会出现“光照强度：二氧化碳浓度……”这种别扭句子。
      t = t.replace(/^([\u4e00-\u9fa5A-Za-z][^\s：:，。；]{1,18})[：:][ \t]*/, '');
      if (t.length < 12 || t.length > 200) continue;
      sentences.push(t);
    }
    return { defs, sections, sentences, terms: defs.map((d) => d.term) };
  }

  /** 在句子中挖掉术语，优先挖第二处，避免出现“____：定义”的怪题 */
  function blankTerm(sentence, term) {
    const positions = [];
    let from = 0;
    while (from <= sentence.length) {
      const at = sentence.indexOf(term, from);
      if (at < 0) break;
      positions.push(at);
      from = at + term.length;
    }
    if (!positions.length) return null;
    const at = positions.find((p) => p > 0) != null ? positions.find((p) => p > 0) : positions[0];
    return sentence.slice(0, at) + '____' + sentence.slice(at + term.length);
  }

  /** 按题目数量给各题型分配题量（余数随机，保证总数准确） */
  function distributeCounts(total, typesArr, rng) {
    const types = (typesArr || []).filter(Boolean);
    const counts = {};
    if (!types.length || total <= 0) return counts;
    const base = Math.floor(total / types.length);
    types.forEach((t) => (counts[t] = base));
    let rest = total - base * types.length;
    let guard = 0;
    while (rest > 0 && guard++ < 500) {
      const t = types[Math.floor((rng ? rng() : Math.random()) * types.length)];
      counts[t] = (counts[t] || 0) + 1;
      rest--;
    }
    // 每种题型至少一道（题量足够时）
    if (total >= types.length) {
      types.forEach((t) => {
        if (counts[t] > 0) return;
        const donor = types.slice().sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0];
        if (counts[donor] > 1) {
          counts[donor]--;
          counts[t] = 1;
        }
      });
    }
    return counts;
  }

  /** 选项去重后打乱，返回 { options, answer } */
  function packOptions(correct, wrongs, rng, optionCount) {
    const wanted = optionCount || 4;
    const seen = new Set();
    const clean = [];
    const push = (text) => {
      const t = String(text == null ? '' : text).trim();
      const key = t.replace(/\s+/g, '');
      if (!t || seen.has(key)) return;
      seen.add(key);
      clean.push(t);
    };
    push(correct);
    for (const w of wrongs) {
      if (clean.length >= wanted) break;
      push(w);
    }
    if (clean.length < 2) return null;
    const options = shuffle(clean, rng);
    return { options, answer: options.indexOf(String(correct).trim()) };
  }

  /** 把数字加一，用于制造错误陈述 */
  function bumpNumber(sentence, rng) {
    const matches = [...sentence.matchAll(/\d+(?:\.\d+)?/g)];
    if (!matches.length) return null;
    const m = matches[Math.floor(rng() * matches.length)];
    const original = m[0];
    let changed;
    if (original.includes('.')) {
      const num = parseFloat(original);
      changed = String(Math.round((num + 1) * 10) / 10);
    } else {
      const num = parseInt(original, 10);
      changed = String(num >= 100 ? num + 10 : num + 1);
    }
    const at = m.index;
    return sentence.slice(0, at) + changed + sentence.slice(at + original.length);
  }

  /** 生成一句“似真实假”的陈述；返回 null 表示无法安全改写 */
  function mutateStatement(sentence, terms, rng) {
    // 1) 用另一个术语替换句中的术语（最常见的错误方式）
    const present = terms.filter((t) => t && sentence.includes(t) && t.length >= 2);
    if (present.length) {
      const from = present[Math.floor(rng() * present.length)];
      const others = terms.filter((t) => t !== from && t.length >= 2 && !sentence.includes(t));
      if (others.length) {
        const to = others[Math.floor(rng() * others.length)];
        return sentence.replace(from, to);
      }
    }
    // 2) 改数字
    const bumped = bumpNumber(sentence, rng);
    if (bumped && bumped !== sentence) return bumped;
    // 3) 反义词 / 易混词替换（注意避开前面已有“不”的情况）
    const pairs = [
      ['少量', '大量'], ['大量', '少量'], ['降低', '升高'], ['升高', '降低'],
      ['延长', '缩短'], ['缩短', '延长'], ['抑制', '促进'], ['促进', '抑制'],
      ['提供', '消耗'], ['消耗', '提供'], ['吸收', '释放'], ['释放', '吸收'],
      ['氧化', '还原'], ['还原', '氧化'], ['氧气', '二氧化碳'], ['二氧化碳', '氧气'],
      ['乳酸', '酒精'], ['酒精', '乳酸'], ['有氧', '无氧'], ['无氧', '有氧'],
      ['有机物', '无机物'], ['无机物', '有机物'], ['第一阶段', '第二阶段'],
      ['第二阶段', '第三阶段'], ['第三阶段', '第二阶段'], ['增加', '减少'],
      ['减少', '增加'], ['加快', '减慢'], ['减慢', '加快'],
      ['可以', '不能'], ['能够', '不能'], ['属于', '不属于'], ['包括', '不包括'],
      ['相同', '不同'], ['大于', '小于'], ['增强', '减弱'], ['正确', '错误'],
      ['是', '不是'], ['有利于', '不利于']
    ];
    for (const pair of pairs) {
      const from = pair[0];
      const to = pair[1];
      const at = sentence.indexOf(from);
      if (at < 0) continue;
      if (sentence.slice(Math.max(0, at - 1), at) === '不') continue;
      if (sentence.includes(to)) continue;
      return sentence.slice(0, at) + to + sentence.slice(at + from.length);
    }
    return null;
  }

  /** 在句子中找一个可挖空的术语 */
  function findTermInSentence(sentence, terms) {
    const sorted = (terms || []).filter((t) => t.length >= 2 && t.length <= 12).sort((a, b) => b.length - a.length);
    for (const t of sorted) {
      if (sentence.includes(t)) return t;
    }
    return null;
  }

  /* ---- 各题型生成器（ctx 里共享已用过的句子/术语，避免重复） ---- */

  function genSingle(ctx) {
    const { defs, sentences, terms, rng, difficulty, title, used } = ctx;
    const optionCount = difficulty === 'easy' ? 3 : 4;
    const tryDefs = shuffle(defs, rng);
    for (const def of tryDefs) {
      if (used.defs.has(def.term)) continue;
      const wrongPool = defs.filter((d) => d.term !== def.term).map((d) => truncate(d.def, 80));
      if (wrongPool.length < optionCount - 1) continue;
      const wrongs = shuffle(wrongPool, rng).slice(0, optionCount - 1);
      const packed = packOptions(truncate(def.def, 80), wrongs, rng, optionCount);
      if (!packed) continue;
      used.defs.add(def.term);
      return {
        type: 'single',
        question: `关于「${def.term}」，下列表述正确的是？`,
        options: packed.options,
        answer: packed.answer,
        acceptable: [],
        explanation: `「${def.term}」：${def.def}${def.section ? `（${title} · ${def.section}）` : ''}`,
        knowledge_point: def.section || def.term,
        source_excerpt: def.def
      };
    }
    // 备选：句子挖空选词
    const picked = pickSentence(ctx, (s) => !!findTermInSentence(s, terms));
    if (!picked) return null;
    const term = findTermInSentence(picked, terms);
    if (!term) return null;
    const wrongs = shuffle(terms.filter((t) => t !== term), rng).slice(0, optionCount - 1);
    const packed = packOptions(term, wrongs, rng, optionCount);
    if (!packed) return null;
    const blanked = blankTerm(picked, term);
    if (!blanked) return null;
    ctx.used.sentences.add(picked);
    return {
      type: 'single',
      question: `请选择最恰当的一项填入横线：\n${blanked}`,
      options: packed.options,
      answer: packed.answer,
      acceptable: [],
      explanation: `原文：${picked}`,
      knowledge_point: ctx.knowledgeHint || '资料要点',
      source_excerpt: picked
    };
  }

  function pickSentence(ctx, predicate) {
    const all = ctx.sentences;
    if (!all.length) return null;
    const unused = all.filter((s) => !ctx.used.sentences.has(s));
    // 语料用完后允许复用：同一个句子可以出不同题型，但相同题目会被去重
    const pool = shuffle(unused.length ? unused : all, ctx.rng);
    for (const s of pool) {
      if (predicate && !predicate(s)) continue;
      return s;
    }
    return null;
  }

  function genMultiple(ctx) {
    const { sentences, terms, sections, rng, used } = ctx;
    // 优先在同一章节内出题，题干与选项才对应得上
    const secPool = shuffle(
      sections.filter((s) => s.heading && s.body.trim().length >= 30),
      rng
    );
    const cleanSectionSentences = (sec) =>
      splitSentences(sec.body)
        .map((s) => s.replace(/^([\u4e00-\u9fa5A-Za-z][^\s：:，。；]{1,18})[：:][ \t]*/, '').trim())
        .filter((s) => s.length >= 12 && s.length <= 200);
    let scope = '资料要点';
    let candidates = sentences;
    for (const sec of secPool) {
      const own = cleanSectionSentences(sec);
      if (own.length >= 3) {
        scope = sec.heading;
        candidates = own;
        break;
      }
    }
    if (candidates.length < 2) return null;
    const available = shuffle(candidates, rng);
    const truths = [];
    for (const s of available) {
      if (truths.length >= 2) break;
      if (truths.includes(s)) continue;
      if (used.sentences.has(s) && available.some((x) => !used.sentences.has(x) && !truths.includes(x))) continue;
      truths.push(s);
    }
    if (truths.length < 2) return null;
    const falses = [];
    for (const s of shuffle(truths.concat(available), rng)) {
      if (falses.length >= 2) break;
      const mutated = mutateStatement(s, terms, rng);
      if (mutated && mutated !== s && !truths.includes(mutated) && !falses.includes(mutated)) {
        falses.push(mutated);
      }
    }
    if (falses.length < 1) return null;
    const all = shuffle(
      truths.map((t) => ({ text: t, ok: true })).concat(falses.map((f) => ({ text: f, ok: false }))),
      rng
    );
    const answer = [];
    all.forEach((item, i) => {
      if (item.ok) answer.push(i);
    });
    truths.forEach((t) => used.sentences.add(t));
    return {
      type: 'multiple',
      question: `根据资料，关于「${scope}」，下列说法正确的有？（多选）`,
      options: all.map((item) => item.text),
      answer,
      acceptable: [],
      explanation: `正确项：\n${answer.map((i) => `· ${all[i].text}`).join('\n')}`,
      knowledge_point: scope !== '资料要点' ? scope : ctx.knowledgeHint || '资料要点',
      source_excerpt: truths.join(' ')
    };
  }

  function genJudge(ctx) {
    const { sentences, terms, rng, used } = ctx;
    const sentence = pickSentence(ctx);
    if (!sentence) return null;
    // 交替真假，保证一套题里判断正误都有
    const makeFalse = ctx.judgeCount % 2 === 1;
    let statement = sentence;
    let isTrue = true;
    if (makeFalse) {
      const mutated = mutateStatement(sentence, terms, rng);
      if (mutated) {
        statement = mutated;
        isTrue = false;
      }
    }
    ctx.judgeCount++;
    used.sentences.add(sentence);
    return {
      type: 'judge',
      question: `判断对错：${statement}`,
      options: ['正确', '错误'],
      answer: isTrue ? 0 : 1,
      acceptable: [],
      explanation: isTrue
        ? `原文：${sentence}`
        : `该说法与原文不符。原文：${sentence}`,
      knowledge_point: ctx.knowledgeHint || '资料要点',
      source_excerpt: sentence
    };
  }

  function genFill(ctx) {
    const { terms, rng, used } = ctx;
    // 优先：含术语的句子挖空
    for (let i = 0; i < 30; i++) {
      const sentence = pickSentence(ctx);
      if (!sentence) break;
      const term = findTermInSentence(sentence, terms);
      if (!term) {
        used.sentences.add(sentence);
        continue;
      }
      const blanked = blankTerm(sentence, term);
      if (!blanked) {
        used.sentences.add(sentence);
        continue;
      }
      used.sentences.add(sentence);
      return {
        type: 'fill',
        question: `填空：${blanked}`,
        options: [],
        answer: term,
        acceptable: uniq([term, term.replace(/\s+/g, ''), term.replace(/（.*?）/g, '').trim()]),
        explanation: `原文：${sentence}`,
        knowledge_point: ctx.knowledgeHint || '资料要点',
        source_excerpt: sentence
      };
    }
    // 备选：挖数字
    for (const sentence of shuffle(ctx.sentences, rng)) {
      if (used.sentences.has(sentence)) continue;
      const m = sentence.match(/\d+(?:\.\d+)?/);
      if (!m) continue;
      used.sentences.add(sentence);
      return {
        type: 'fill',
        question: `填空：${sentence.replace(m[0], '____')}`,
        options: [],
        answer: m[0],
        acceptable: [m[0]],
        explanation: `原文：${sentence}`,
        knowledge_point: ctx.knowledgeHint || '资料要点',
        source_excerpt: sentence
      };
    }
    return null;
  }

  function genTerm(ctx) {
    const { defs, rng, used } = ctx;
    for (const def of shuffle(defs, rng)) {
      if (used.defs.has(def.term)) continue;
      if (def.def.length < 8) continue;
      used.defs.add(def.term);
      return {
        type: 'term',
        question: `名词解释：${def.term}`,
        options: [],
        answer: def.def,
        acceptable: [],
        explanation: `参考答案：${def.def}`,
        knowledge_point: def.section || def.term,
        source_excerpt: def.def
      };
    }
    return null;
  }

  function genShort(ctx) {
    const { sections, rng, used } = ctx;
    const candidates = shuffle(
      sections.filter((s) => s.heading && s.body.length >= 20 && !used.sections.has(s.heading)),
      rng
    );
    for (const sec of candidates) {
      const pts = keySentences(sec.body, 3);
      if (pts.length < 1) continue;
      used.sections.add(sec.heading);
      return {
        type: 'short',
        question: `简述「${sec.heading}」的主要内容。`,
        options: [],
        answer: pts.join(' '),
        acceptable: [],
        explanation: `参考要点：\n${pts.map((p, i) => `${i + 1}. ${p}`).join('\n')}`,
        knowledge_point: sec.heading,
        source_excerpt: sec.body.slice(0, 160)
      };
    }
    // 无标题时用“资料中的某个知识点”
    const def = shuffle(ctx.defs.filter((d) => !used.defs.has(d.term)), rng)[0];
    if (!def) return null;
    const related = ctx.sentences.filter((s) => s.includes(def.term)).slice(0, 3);
    if (!related.length) return null;
    used.defs.add(def.term);
    return {
      type: 'short',
      question: `简述「${def.term}」的相关内容。`,
      options: [],
      answer: related.join(' '),
      acceptable: [],
      explanation: `参考要点：\n${related.map((p, i) => `${i + 1}. ${p}`).join('\n')}`,
      knowledge_point: def.section || def.term,
      source_excerpt: related.join(' ')
    };
  }

  function genEssay(ctx) {
    const { sections, rng, used } = ctx;
    const candidates = shuffle(
      sections.filter((s) => s.heading && s.body.length >= 40 && !used.sections.has(s.heading)),
      rng
    );
    for (const sec of candidates) {
      const pts = keySentences(sec.body, 4);
      if (pts.length < 2) continue;
      used.sections.add(sec.heading);
      return {
        type: 'essay',
        question: `结合资料，论述「${sec.heading}」的核心内容与意义。`,
        options: [],
        answer: pts.join(' '),
        acceptable: [],
        explanation: `评分参考（答出要点、结合资料、条理清晰即可）：\n${pts
          .map((p, i) => `${i + 1}. ${p}`)
          .join('\n')}`,
        knowledge_point: sec.heading,
        source_excerpt: sec.body.slice(0, 200)
      };
    }
    // 兜底：整篇资料论述
    const pts = keySentences(ctx.sentences.join('。'), 4);
    if (pts.length < 2) return null;
    const kp = ctx.knowledgeHint || ctx.title || '资料要点';
    if (used.sections.has('__whole__')) return null;
    used.sections.add('__whole__');
    return {
      type: 'essay',
      question: `结合资料，论述「${kp}」的核心内容与你的理解。`,
      options: [],
      answer: pts.join(' '),
      acceptable: [],
      explanation: `评分参考（答出要点、结合资料、条理清晰即可）：\n${pts
        .map((p, i) => `${i + 1}. ${p}`)
        .join('\n')}`,
      knowledge_point: kp,
      source_excerpt: pts.join(' ')
    };
  }

  const GENERATORS = {
    single: genSingle,
    multiple: genMultiple,
    judge: genJudge,
    fill: genFill,
    term: genTerm,
    short: genShort,
    essay: genEssay
  };

  /** 根据难度权重挑一个难度 */
  function pickDifficulty(weights, rng) {
    const entries = Object.keys(weights || {}).filter((k) => weights[k] > 0);
    if (!entries.length) return 'medium';
    const total = entries.reduce((s, k) => s + weights[k], 0);
    let r = rng() * total;
    for (const k of entries) {
      r -= weights[k];
      if (r <= 0) return k;
    }
    return entries[entries.length - 1];
  }

  /**
   * 生成题目（AI 不可用时的离线方案，也是 AI 失败时的兜底）。
   *
   * 入参：
   *   text, materialTitle, subject, chapter,
   *   types: 题型数组；count: 总题数；difficulty: easy|medium|hard
   *   knowledgePoints: 只针对这些章节出题
   *   typeCounts: 直接指定各题型数量（随机组卷用）
   *   difficultyMix: {easy:4, medium:4, hard:2} 难度分布（随机组卷用）
   *   seed: 随机种子
   * 返回：
   *   { questions, meta }
   */
  function generateQuiz(input) {
    const opts = Object.assign(
      {
        text: '',
        materialTitle: '资料',
        subject: '',
        chapter: '',
        types: ['single', 'judge', 'fill'],
        count: 10,
        difficulty: 'medium',
        knowledgePoints: [],
        typeCounts: null,
        difficultyMix: null,
        seed: 1,
        shuffleQuestions: false
      },
      input || {}
    );
    const rng = mulberry32(opts.seed);
    const text = filterByKnowledgePoints(String(opts.text || ''), opts.knowledgePoints);
    const pools = collectPools(text);
    if (!pools.sentences.length && !pools.defs.length) {
      return { questions: [], meta: { requested: opts.count, generated: 0, reason: '资料内容太少，无法出题' } };
    }
    const requestedTypes = uniq((opts.types || []).filter((t) => GENERATORS[t]));
    const counts = opts.typeCounts
      ? Object.assign({}, opts.typeCounts)
      : distributeCounts(opts.count, requestedTypes, rng);
    const activeTypes = Object.keys(counts).filter((t) => counts[t] > 0 && GENERATORS[t]);
    const ctx = {
      defs: pools.defs,
      sections: pools.sections,
      sentences: pools.sentences,
      terms: pools.terms,
      rng,
      title: opts.materialTitle,
      difficulty: opts.difficulty,
      knowledgeHint: opts.chapter || '',
      used: { defs: new Set(), sentences: new Set(), sections: new Set() },
      judgeCount: 0
    };
    const questions = [];
    const seen = new Set();
    const keyOf = (q) =>
      `${q.type}|${q.question.replace(/\s+/g, '')}|${(q.options || []).join('§')}`;
    const tryGenerate = (type) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const difficulty = opts.difficultyMix
          ? pickDifficulty(opts.difficultyMix, rng)
          : opts.difficulty;
        ctx.difficulty = difficulty;
        const q = GENERATORS[type](ctx);
        if (!q) continue;
        const key = keyOf(q);
        if (seen.has(key)) continue;
        seen.add(key);
        q.difficulty = difficulty;
        q.points = pointsFor(q.type);
        q.subject = opts.subject || '';
        q.chapter = opts.chapter || '';
        return q;
      }
      return null;
    };
    for (const type of activeTypes) {
      const need = counts[type] || 0;
      for (let i = 0; i < need; i++) {
        const q = tryGenerate(type);
        if (q) questions.push(q);
      }
    }
    // 某一题型语料不足时，用其他已选题型把题量补足（保证“生成 N 道”尽量兑现）
    let guard = 0;
    let misses = 0;
    while (questions.length < opts.count && guard++ < opts.count * 6 && misses < activeTypes.length * 4) {
      const type = pick(activeTypes, rng);
      const q = tryGenerate(type);
      if (q) {
        questions.push(q);
        misses = 0;
      } else {
        misses++;
      }
    }
    if (opts.shuffleQuestions) {
      const shuffled = shuffle(questions, rng);
      questions.length = 0;
      questions.push(...shuffled);
    }
    questions.forEach((q, i) => {
      q.id = `q_${opts.seed}_${i}`;
    });
    return {
      questions,
      meta: {
        requested: opts.count,
        generated: questions.length,
        types: activeTypes,
        difficulty: opts.difficulty,
        materialTitle: opts.materialTitle,
        subject: opts.subject,
        chapter: opts.chapter
      }
    };
  }

  /* --------------------------- 统计 --------------------------- */

  /**
   * 汇总学习数据。
   * data: { materials, notes, mistakes, confusions, records, learningItems }
   */
  function computeStats(data, now) {
    const d = data || {};
    const materials = d.materials || [];
    const notes = d.notes || [];
    const mistakes = d.mistakes || [];
    const confusions = d.confusions || [];
    const records = d.records || [];
    const learningItems = d.learningItems || [];
    const current = toDate(now || new Date());

    const masteredMistakes = mistakes.filter((m) => m.mastered).length;
    const dueMistakes = mistakes.filter((m) => isDue(m, current)).length;
    const masteredConfusions = confusions.filter((c) => c.mastered).length;

    let answered = 0;
    let correct = 0;
    for (const r of records) {
      answered += Number(r.total_count) || 0;
      correct += Number(r.correct_count) || 0;
    }
    const todayKey = formatDate(current);
    const todayRecords = records.filter((r) => formatDate(r.created_at) === todayKey);
    const todayCount = todayRecords.reduce((s, r) => s + (Number(r.total_count) || 0), 0);

    // 近 7 天
    const week = [];
    for (let i = 6; i >= 0; i--) {
      const day = addDays(current, -i);
      const key = formatDate(day);
      const dayRecords = records.filter((r) => formatDate(r.created_at) === key);
      const total = dayRecords.reduce((s, r) => s + (Number(r.total_count) || 0), 0);
      const ok = dayRecords.reduce((s, r) => s + (Number(r.correct_count) || 0), 0);
      week.push({
        date: key,
        label: `${day.getMonth() + 1}/${day.getDate()}`,
        weekday: '日一二三四五六'[day.getDay()],
        count: total,
        correct: ok,
        total
      });
    }

    // 连续学习天数
    const activeDays = new Set(records.map((r) => formatDate(r.created_at)));
    let streak = 0;
    let cursor = startOfDay(current);
    if (!activeDays.has(formatDate(cursor))) cursor = addDays(cursor, -1);
    while (activeDays.has(formatDate(cursor))) {
      streak++;
      cursor = addDays(cursor, -1);
    }

    // 薄弱知识点：错得多的排前面
    const kpMap = new Map();
    const touch = (name) => {
      const key = String(name || '').trim();
      if (!key) return null;
      if (!kpMap.has(key)) kpMap.set(key, { name: key, total: 0, correct: 0, mistakes: 0 });
      return kpMap.get(key);
    };
    for (const r of records) {
      const item = touch(r.knowledge_point);
      if (!item) continue;
      item.total += Number(r.total_count) || 0;
      item.correct += Number(r.correct_count) || 0;
    }
    for (const m of mistakes) {
      const item = touch(m.knowledge_point);
      if (item) item.mistakes += 1;
    }
    const weakPoints = Array.from(kpMap.values())
      .map((item) => ({
        name: item.name,
        total: item.total,
        correct: item.correct,
        mistakes: item.mistakes,
        wrong: Math.max(0, item.total - item.correct) + item.mistakes,
        accuracy: item.total ? Math.round((item.correct / item.total) * 100) : null
      }))
      .filter((item) => item.wrong > 0 || item.total > 0)
      .sort((a, b) => b.wrong - a.wrong || (a.accuracy == null ? 101 : a.accuracy) - (b.accuracy == null ? 101 : b.accuracy))
      .slice(0, 6);

    // 各题型练习情况
    const typeMap = new Map();
    for (const r of records) {
      const key = r.question_type || r.type || 'other';
      if (!typeMap.has(key)) typeMap.set(key, { type: key, total: 0, correct: 0 });
      const item = typeMap.get(key);
      item.total += Number(r.total_count) || 0;
      item.correct += Number(r.correct_count) || 0;
    }

    return {
      materials: materials.length,
      notes: notes.length,
      learningItems: learningItems.length,
      mistakes: {
        total: mistakes.length,
        mastered: masteredMistakes,
        pending: mistakes.length - masteredMistakes,
        due: dueMistakes
      },
      confusions: {
        total: confusions.length,
        mastered: masteredConfusions,
        pending: confusions.length - masteredConfusions
      },
      quiz: {
        answered,
        correct,
        accuracy: answered ? Math.round((correct / answered) * 100) : 0
      },
      today: { count: todayCount, records: todayRecords.length },
      week,
      streak,
      weakPoints,
      typeStats: Array.from(typeMap.values()).map((item) => ({
        type: item.type,
        label: TYPE_LABEL[item.type] || item.type,
        total: item.total,
        correct: item.correct,
        accuracy: item.total ? Math.round((item.correct / item.total) * 100) : 0
      })),
      updatedAt: new Date().toISOString()
    };
  }

  /* ------------------------ Markdown 导出 ------------------------ */

  function mdCell(text) {
    return String(text == null ? '' : text).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
  }

  /** 错题本导出 Markdown */
  function exportMistakesMarkdown(rows, opts) {
    const list = rows || [];
    const options = opts || {};
    const now = options.now || new Date();
    const mastered = list.filter((m) => m.mastered).length;
    const lines = [];
    lines.push('# 易错题本');
    lines.push('');
    lines.push(`> 导出时间：${formatDateTime(now)}　共 ${list.length} 题　已掌握 ${mastered}　待复习 ${list.length - mastered}`);
    lines.push('');
    if (!list.length) {
      lines.push('_暂无错题，继续加油！_');
    }
    const bySubject = groupBy(list, (m) => m.subject || '未分类');
    for (const subject of Array.from(bySubject.keys()).sort()) {
      lines.push(`## ${subject}`);
      lines.push('');
      const items = bySubject.get(subject).slice().sort((a, b) => {
        const am = a.mastered ? 1 : 0;
        const bm = b.mastered ? 1 : 0;
        if (am !== bm) return am - bm;
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
      });
      items.forEach((m, i) => {
        const status = m.mastered ? '已掌握' : '待复习';
        lines.push(`### ${i + 1}. ${m.knowledge_point || '未标注知识点'}（${typeLabel(m.question_type || 'single')}）`);
        lines.push('');
        lines.push(`- **题目**：${oneLine(m.question)}`);
        lines.push(`- **我的答案**：${oneLine(m.my_answer) || '（未填写）'}`);
        lines.push(`- **正确答案**：${oneLine(m.correct_answer) || '（未填写）'}`);
        lines.push(`- **错误原因**：${oneLine(m.reason) || '（未填写）'}`);
        lines.push(`- **知识点**：${m.knowledge_point || '未标注'}`);
        if (m.chapter) lines.push(`- **章节**：${m.chapter}`);
        lines.push(`- **收录日期**：${formatDate(m.created_at)}`);
        lines.push(`- **复习状态**：${status}　已复习 ${m.review_count || 0} 次　下次复习 ${m.next_review_at ? formatDate(m.next_review_at) : '未安排'}`);
        lines.push('');
      });
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }

  /** 易混淆知识点导出 Markdown */
  function exportConfusionsMarkdown(rows, opts) {
    const list = rows || [];
    const options = opts || {};
    const now = options.now || new Date();
    const mastered = list.filter((c) => c.mastered).length;
    const lines = [];
    lines.push('# 易混淆知识点');
    lines.push('');
    lines.push(`> 导出时间：${formatDateTime(now)}　共 ${list.length} 组　已分清 ${mastered}　待区分 ${list.length - mastered}`);
    lines.push('');
    if (!list.length) {
      lines.push('_暂无疑混淆知识点。_');
    }
    const bySubject = groupBy(list, (c) => c.subject || '未分类');
    for (const subject of Array.from(bySubject.keys()).sort()) {
      lines.push(`## ${subject}`);
      lines.push('');
      bySubject.get(subject).forEach((c, i) => {
        const concepts = Array.isArray(c.concepts) ? c.concepts : [];
        const title = concepts.map((x) => x.name || x).join(' vs ') || `第 ${i + 1} 组`;
        lines.push(`### ${i + 1}. ${title}`);
        lines.push('');
        concepts.forEach((x) => {
          lines.push(`- **${x.name || '概念'}**：${oneLine(x.desc) || '（未填写）'}`);
        });
        lines.push('');
        lines.push(`- **核心区别**：${oneLine(c.difference) || '（未填写）'}`);
        lines.push(`- **记忆口诀**：${oneLine(c.mnemonic) || '（未填写）'}`);
        lines.push(`- **易错点**：${oneLine(c.pitfalls) || '（未填写）'}`);
        lines.push(`- **资料来源**：${oneLine(c.source) || '（未填写）'}`);
        lines.push(`- **状态**：${c.mastered ? '已分清' : '待区分'}`);
        lines.push('');
      });
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }

  /* --------------------------- 其他小工具 --------------------------- */

  /** 校验一道题的结构，供 AI 结果清洗与保存前检查 */
  function normalizeQuestion(raw, fallback) {
    if (!raw || typeof raw !== 'object') return null;
    let type = String(raw.type || '').trim();
    if (!TYPE_LABEL[type]) {
      // 允许 AI 直接返回中文题型
      const reverse = Object.keys(TYPE_LABEL).find((k) => TYPE_LABEL[k] === type);
      type = reverse || (fallback && fallback.type) || '';
    }
    if (!TYPE_LABEL[type]) return null;
    const q = {
      id: raw.id || uid('q'),
      type,
      question: String(raw.question || '').trim(),
      options: Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : [],
      answer: raw.answer,
      acceptable: Array.isArray(raw.acceptable) ? raw.acceptable.map((a) => String(a)) : [],
      explanation: String(raw.explanation || '').trim(),
      knowledge_point: String(raw.knowledge_point || raw.knowledgePoint || '').trim(),
      difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
      points: Number(raw.points) || pointsFor(type)
    };
    if (!q.question) return null;
    if (type === 'single' || type === 'judge') {
      if (type === 'judge') q.options = ['正确', '错误'];
      if (!q.options.length) return null;
      const idx = Number(q.answer);
      if (!Number.isInteger(idx) || idx < 0 || idx >= q.options.length) return null;
      q.answer = idx;
    } else if (type === 'multiple') {
      if (!q.options.length) return null;
      const arr = Array.isArray(q.answer) ? q.answer.map(Number) : [Number(q.answer)];
      const valid = uniq(arr.filter((n) => Number.isInteger(n) && n >= 0 && n < q.options.length));
      if (!valid.length) return null;
      q.answer = valid.sort((a, b) => a - b);
    } else if (type === 'fill') {
      if (!String(q.answer == null ? '' : q.answer).trim()) return null;
      q.answer = String(q.answer).trim();
    } else {
      if (!String(q.answer == null ? '' : q.answer).trim()) return null;
      q.answer = String(q.answer).trim();
    }
    return q;
  }

  /** 计算试卷总分 */
  function totalPoints(questions) {
    return (questions || []).reduce((s, q) => s + (Number(q.points) || pointsFor(q.type)), 0);
  }

  /** 试卷作答得分（主观题按手动标记计入） */
  function scoreQuiz(questions, results) {
    let score = 0;
    let autoTotal = 0;
    let autoScore = 0;
    let manualTotal = 0;
    let manualScore = 0;
    (questions || []).forEach((q, i) => {
      const r = results[i] || {};
      const pts = Number(q.points) || pointsFor(q.type);
      if (r.auto) {
        autoTotal += pts;
        if (r.correct) {
          autoScore += pts;
          score += pts;
        }
      } else {
        manualTotal += pts;
        if (r.correct === true) {
          manualScore += pts;
          score += pts;
        }
      }
    });
    return { score, autoTotal, autoScore, manualTotal, manualScore, total: totalPoints(questions) };
  }

  /* ----------------------------- 导出 ----------------------------- */

  return {
    INTERVALS,
    TYPE_LABEL,
    TYPE_POINTS,
    OBJECTIVE_TYPES,
    SUBJECTIVE_TYPES,
    uid,
    nowISO,
    toDate,
    formatDate,
    formatDateTime,
    friendlyDate,
    startOfDay,
    addDays,
    daysBetween,
    truncate,
    oneLine,
    uniq,
    groupBy,
    mulberry32,
    randomInt,
    shuffle,
    pick,
    tokenize,
    splitSentences,
    splitSections,
    chunkText,
    buildIndex,
    retrieve,
    sentenceScore,
    extractDefinitions,
    keySentences,
    normalizeAnswer,
    answerMatches,
    gradeQuestion,
    isDue,
    reviewMistake,
    mistakeStatus,
    sortForReview,
    buildMindMap,
    buildFlashcards,
    summarize,
    generateQuiz,
    filterByKnowledgePoints,
    distributeCounts,
    computeStats,
    exportMistakesMarkdown,
    exportConfusionsMarkdown,
    normalizeQuestion,
    totalPoints,
    scoreQuiz,
    typeLabel,
    pointsFor,
    mdCell
  };
});
