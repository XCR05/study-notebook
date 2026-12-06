/* =========================================================================
 * ai.js —— AI 能力与离线兜底
 * -------------------------------------------------------------------------
 * 设计原则：
 *   1. AI 是“增强项”，不是必需项。没配置密钥时，问答用检索摘录、
 *      出题用本地算法，功能仍然完整可用；
 *   2. AI 调用失败、返回格式不对时，自动回退到本地结果，并提示用户；
 *   3. 问答严格基于检索到的资料片段，要求模型标注来源、不得编造。
 * ====================================================================== */
(function () {
  'use strict';

  const CORE = window.SNCore;
  const Store = window.SNStore;
  const CFG = window.SN_CONFIG || {};

  function getConfig() {
    const s = (Store && Store.settings) || {};
    const serverReady = !!(Store && Store.serverAI === true);
    const useServer = !!s.aiUseServer || (!s.aiKey && serverReady);
    return {
      baseUrl: String(s.aiBaseUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(s.aiKey || '').trim(),
      model: String(s.aiModel || 'deepseek-chat').trim(),
      temperature: s.aiTemperature == null ? 0.3 : Number(s.aiTemperature),
      useServer: useServer,
      timeout: (CFG.ai && CFG.ai.timeoutMs) || 60000
    };
  }

  /** 是否具备调用 AI 的条件 */
  function available() {
    const c = getConfig();
    if (c.useServer) return !!(Store && Store.apiBase() && Store.serverAI === true);
    return !!(c.baseUrl && c.apiKey);
  }

  function status() {
    const c = getConfig();
    if (c.useServer) {
      if (available()) {
        return { available: true, label: 'AI 已连接（服务器代理）', hint: '密钥保存在服务器环境变量中' };
      }
      return {
        available: false,
        label: '离线模式',
        hint: '服务器未配置 AI 密钥，问答与出题使用本地算法'
      };
    }
    if (c.baseUrl && c.apiKey) {
      return { available: true, label: `AI 已连接 · ${c.model}`, hint: c.baseUrl };
    }
    return {
      available: false,
      label: '离线模式',
      hint: '未配置 AI 密钥：问答为资料原文摘录，出题为本地算法'
    };
  }

  /** 调用 OpenAI 兼容的 chat/completions */
  async function chat(messages, opts) {
    const options = opts || {};
    const c = getConfig();
    if (!available()) throw new Error('尚未配置 AI 接口');
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), options.timeout || c.timeout) : null;
    try {
      let url;
      let payload;
      if (c.useServer) {
        url = Store.apiBase() + '/ai/chat';
        payload = {
          messages,
          model: c.model,
          temperature: options.temperature == null ? c.temperature : options.temperature,
          json: !!options.json
        };
      } else {
        let base = c.baseUrl;
        if (!/\/chat\/completions$/i.test(base)) base += '/chat/completions';
        url = base;
        payload = {
          model: c.model,
          messages,
          temperature: options.temperature == null ? c.temperature : options.temperature,
          stream: false
        };
        if (options.json) payload.response_format = { type: 'json_object' };
      }
      const headers = { 'Content-Type': 'application/json' };
      if (!c.useServer) headers.Authorization = 'Bearer ' + c.apiKey;
      else {
        const token = window.SNApi ? window.SNApi.token() : '';
        if (token) headers.Authorization = 'Bearer ' + token;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`AI 接口返回 ${res.status}${text ? '：' + text.slice(0, 160) : ''}`);
      }
      const data = await res.json();
      // 兼容 OpenAI 格式、server.js 代理格式 {content}
      if (typeof data.content === 'string') return data.content;
      const content =
        data &&
        data.choices &&
        data.choices[0] &&
        data.choices[0].message &&
        data.choices[0].message.content;
      if (typeof content === 'string') return content;
      throw new Error('AI 返回内容为空');
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('AI 请求超时，请检查网络或接口地址');
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 清洗并解析 AI 返回的 JSON */
  function parseJSON(text) {
    let s = String(text || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('AI 未返回有效的 JSON');
    return JSON.parse(s.slice(start, end + 1));
  }

  /* --------------------------- 资料问答 --------------------------- */

  function makeSources(hits) {
    return hits.map((h, i) => ({
      no: i + 1,
      id: h.id || h.material_id || 'chunk_' + i,
      title: h.title || '未命名资料',
      subject: h.subject || '',
      snippet: h.snippet || h.text.slice(0, 120),
      score: h.score
    }));
  }

  /** 离线：抽取式回答，只摘录资料原文 */
  function offlineAnswer(question, chunks) {
    const index = CORE.buildIndex(chunks);
    const minScore = (CFG.retrieval && CFG.retrieval.minScore) || 0.12;
    const hits = CORE.retrieve(question, index, { k: 5, minScore });
    if (!hits.length) {
      return {
        text:
          '在已上传的资料中没有找到与这个问题相关的内容。\n\n可以试试：\n1. 换一个更具体的问法（带上术语）；\n2. 先上传相关章节的 PDF 或笔记；\n3. 检查当前选择的范围是不是“全部资料”。',
        sources: [],
        mode: 'offline',
        grounded: false
      };
    }
    const picked = [];
    for (const hit of hits) {
      const sents = CORE.splitSentences(hit.text).filter((s) => s.length >= 10 && s.length <= 180);
      const ranked = sents
        .map((s) => ({ s, score: CORE.sentenceScore(question, s) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 2);
      for (const r of ranked) {
        if (r.score < 0.06) continue;
        if (picked.some((p) => p.text === r.s)) continue;
        picked.push({ text: r.s, hit });
      }
    }
    if (!picked.length) {
      for (const hit of hits.slice(0, 1)) {
        const first = CORE.splitSentences(hit.text)[0];
        if (first) picked.push({ text: first, hit });
      }
    }
    const sources = makeSources(hits);
    const body = picked
      .slice(0, 4)
      .map((p, i) => {
        const no = sources.findIndex((s) => s.id === (p.hit.id || p.hit.material_id)) + 1;
        return `${i + 1}. ${p.text}${no > 0 ? ` [${no}]` : ''}`;
      })
      .join('\n');
    return {
      text: `根据资料，可以找到以下内容：\n\n${body}\n\n> 以上为资料原文摘录（离线检索模式，未使用 AI 改写）。`,
      sources,
      mode: 'offline',
      grounded: true
    };
  }

  /** 问答：AI 优先，失败或未配置时回退到检索摘录 */
  async function answer(input) {
    const question = String((input && input.question) || '').trim();
    const chunks = (input && input.chunks) || [];
    const scopeLabel = (input && input.scopeLabel) || '全部资料';
    if (!question) throw new Error('请输入问题');
    if (!chunks.length) {
      return {
        text: '当前范围里还没有可用的资料。请先在「资料库」上传 PDF / TXT / Markdown 笔记，再提问。',
        sources: [],
        mode: 'offline',
        grounded: false
      };
    }
    if (!available()) return offlineAnswer(question, chunks);

    const index = CORE.buildIndex(chunks);
    const minScore = (CFG.retrieval && CFG.retrieval.minScore) || 0.12;
    const hits = CORE.retrieve(question, index, { k: 5, minScore });
    if (!hits.length) return offlineAnswer(question, chunks);

    const context = hits
      .map((h, i) => `[${i + 1}] 《${h.title || '资料'}》${h.subject ? `（${h.subject}）` : ''}\n${h.text}`)
      .join('\n\n');
    const messages = [
      {
        role: 'system',
        content:
          '你是严谨的学习助手。只能依据用户提供的【资料】回答，不得使用资料之外的知识，不得编造。' +
          '每个关键结论后用 [编号] 标注来源。若资料不足以回答，就明确说“资料中没有找到相关内容”，并说明缺什么。用简洁中文，分点作答。'
      },
      {
        role: 'user',
        content: `【资料】（范围：${scopeLabel}）\n${context}\n\n【问题】${question}`
      }
    ];
    try {
      const text = await chat(messages);
      return { text, sources: makeSources(hits), mode: 'ai', grounded: true };
    } catch (e) {
      const fallback = offlineAnswer(question, chunks);
      fallback.warning = `AI 调用失败（${e.message}），已改用本地检索回答`;
      return fallback;
    }
  }

  /* ----------------------------- 出题 ----------------------------- */

  function typeRules(types) {
    return (types || [])
      .map((t) => `${CORE.TYPE_LABEL[t] || t}（type="${t}"）`)
      .join('、');
  }

  /**
   * 生成题目：先跑一遍本地算法作为“保底”，再尝试让 AI 生成更高质量的题。
   * 无论 AI 是否可用，返回结构一致：{ questions, mode, warning? }
   */
  async function makeQuiz(input) {
    const opts = Object.assign({}, input || {});
    const offline = CORE.generateQuiz(opts);
    if (!available()) {
      return { questions: offline.questions, meta: offline.meta, mode: 'offline' };
    }
    const types = (opts.types || []).filter((t) => CORE.TYPE_LABEL[t]);
    const prompt = `请依据下面的资料出题，严格返回 JSON（不要输出 Markdown 代码块或解释文字）。

资料标题：《${opts.materialTitle || '资料'}》${opts.subject ? `，科目：${opts.subject}` : ''}
要求题量：${opts.count || 10} 道
题型要求：${typeRules(types)}
难度要求：${{ easy: '简单', medium: '中等', hard: '困难' }[opts.difficulty] || '中等'}${
      opts.knowledgePoints && opts.knowledgePoints.length
        ? `\n只针对这些章节/知识点：${opts.knowledgePoints.join('、')}`
        : ''
    }

JSON 结构：
{"questions":[{"type":"single","question":"题干","options":["选项A","选项B","选项C","选项D"],"answer":0,"acceptable":[],"explanation":"解析","knowledge_point":"章节名","difficulty":"medium"}]}

出题规则：
1. type 只能是 single、multiple、judge、fill、term、short、essay；
2. single：4 个选项，answer 是正确选项下标；multiple：4 个选项，answer 是正确下标数组（至少 2 个）；
3. judge：options 固定为 ["正确","错误"]，answer 为 0 或 1；
4. fill：answer 为字符串，acceptable 放同义写法；题干用 ____ 表示空格；
5. term/short/essay：answer 为参考答案，explanation 给出评分要点；
6. 每题必须有 explanation，knowledge_point 用资料中的章节名；不要出资料以外的内容。

【资料】
${String(opts.text || '').slice(0, 12000)}`;

    try {
      const raw = await chat(
        [
          { role: 'system', content: '你是严谨的出题老师，只根据给定资料出题，答案必须能在资料中找到依据。' },
          { role: 'user', content: prompt }
        ],
        { json: true, temperature: 0.2, timeout: 90000 }
      );
      const data = parseJSON(raw);
      const list = Array.isArray(data.questions) ? data.questions : [];
      const cleaned = [];
      for (const item of list) {
        const q = CORE.normalizeQuestion(item);
        if (!q) continue;
        if (types.length && !types.includes(q.type)) continue;
        if (cleaned.some((x) => x.question === q.question)) continue;
        cleaned.push(q);
      }
      if (!cleaned.length) throw new Error('AI 返回的题目格式不正确');
      // AI 题量不足时用本地题补齐
      const merged = cleaned.slice(0, opts.count || 10);
      if (merged.length < (opts.count || 10)) {
        for (const q of offline.questions) {
          if (merged.length >= (opts.count || 10)) break;
          if (merged.some((x) => x.question === q.question)) continue;
          merged.push(q);
        }
      }
      merged.forEach((q, i) => {
        q.id = `q_ai_${Date.now().toString(36)}_${i}`;
      });
      return {
        questions: merged,
        meta: Object.assign({}, offline.meta, { generated: merged.length }),
        mode: 'ai'
      };
    } catch (e) {
      return {
        questions: offline.questions,
        meta: offline.meta,
        mode: 'offline',
        warning: `AI 出题失败（${e.message}），已改用本地出题`
      };
    }
  }

  /* --------------------------- 易混淆口诀 --------------------------- */

  function offlineMnemonic(a, b, difference) {
    const da = CORE.truncate(difference || '核心特征不同', 14);
    return `${a} ≠ ${b}：抓住「${da}」，A 想 ${CORE.truncate(a, 4)}，B 想 ${CORE.truncate(b, 4)}。`;
  }

  /** 为两个易混概念生成记忆口诀；AI 不可用时给出一句模板口诀 */
  async function makeMnemonic(a, b, difference, extra) {
    const nameA = String(a || '').trim();
    const nameB = String(b || '').trim();
    if (!nameA || !nameB) throw new Error('请先填写两个概念的名称');
    if (!available()) return { text: offlineMnemonic(nameA, nameB, difference), mode: 'offline' };
    try {
      const raw = await chat(
        [
          {
            role: 'system',
            content: '你擅长把易混概念编成短小好记的中文口诀。只输出一句口诀，不超过 40 个字，不要解释。'
          },
          {
            role: 'user',
            content: `概念A：${nameA}\n概念B：${nameB}\n核心区别：${difference || '（未填写）'}\n易错点：${
              extra || '（未填写）'
            }\n请生成一句便于区分两者的记忆口诀。`
          }
        ],
        { temperature: 0.8, timeout: 30000 }
      );
      const text = String(raw || '').trim().replace(/^["“]|["”]$/g, '');
      if (!text) throw new Error('AI 返回为空');
      return { text, mode: 'ai' };
    } catch (e) {
      return { text: offlineMnemonic(nameA, nameB, difference), mode: 'offline', warning: e.message };
    }
  }

  /** 先做一次连通性测试（设置页用） */
  async function test() {
    if (!available()) throw new Error('请先填写 AI 接口地址和密钥，或连接带 AI 的服务器');
    const text = await chat([{ role: 'user', content: '请只回复两个字：正常' }], { timeout: 30000 });
    return String(text || '').trim();
  }

  window.SNAI = {
    available,
    status,
    chat,
    answer,
    makeQuiz,
    makeMnemonic,
    test,
    offlineAnswer,
    parseJSON
  };
})();
