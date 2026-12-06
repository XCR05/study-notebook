/* 核心逻辑单元测试：node tests/core.test.cjs */
'use strict';

const assert = require('node:assert');
const C = require('../frontend/core.js');

const SAMPLE = `# 细胞呼吸

细胞呼吸是指有机物在细胞内经过一系列氧化分解，释放能量并生成 ATP 的过程。

## 有氧呼吸

有氧呼吸的主要场所是线粒体。第一阶段在细胞质基质中进行，产生少量 ATP。

第二阶段在线粒体基质中进行，产生二氧化碳和少量 ATP。

第三阶段在线粒体内膜上进行，产生大量 ATP 和水。

## 无氧呼吸

无氧呼吸的场所是细胞质基质。无氧呼吸的产物是乳酸或酒精和二氧化碳。

## 意义

细胞呼吸为生命活动提供能量，是生物体内物质代谢和能量代谢的枢纽。

## 应用

粮食储藏：降低温度、降低氧气浓度可以抑制细胞呼吸，减少有机物消耗。

水果保鲜：适当降低温度并保持一定湿度，可以延长保鲜时间。
`;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

console.log('\n[1] 文本处理与检索');
test('tokenize 中文二元组', () => {
  assert.deepStrictEqual(C.tokenize('细胞呼吸'), ['细胞', '胞呼', '呼吸']);
  assert.deepStrictEqual(C.tokenize('ATP'), ['atp']);
});
test('chunkText 切块且不丢内容', () => {
  const chunks = C.chunkText(SAMPLE, { size: 120, overlap: 20 });
  assert.ok(chunks.length > 1);
  assert.ok(chunks.some((c) => c.includes('线粒体')));
});
test('retrieve 能召回相关段落', () => {
  const index = C.buildIndex(C.chunkText(SAMPLE));
  const hits = C.retrieve('有氧呼吸的场所是哪里', index);
  assert.ok(hits.length > 0);
  assert.ok(hits[0].text.includes('线粒体'));
});
test('retrieve 对无关问题返回空', () => {
  const index = C.buildIndex(C.chunkText(SAMPLE));
  const hits = C.retrieve('量子纠缠的贝尔不等式', index);
  assert.strictEqual(hits.length, 0);
});
test('splitSections 识别标题', () => {
  const secs = C.splitSections(SAMPLE);
  assert.deepStrictEqual(secs.map((s) => s.heading), ['细胞呼吸', '有氧呼吸', '无氧呼吸', '意义', '应用']);
});
test('extractDefinitions 抽取术语', () => {
  const defs = C.extractDefinitions(SAMPLE);
  const terms = defs.map((d) => d.term);
  assert.ok(terms.includes('细胞呼吸'));
  assert.ok(terms.includes('有氧呼吸'));
  assert.ok(terms.includes('无氧呼吸'));
});

console.log('\n[2] 出题');
const quiz = C.generateQuiz({
  text: SAMPLE,
  materialTitle: '生物笔记',
  subject: '生物',
  types: ['single', 'multiple', 'judge', 'fill', 'term', 'short', 'essay'],
  count: 14,
  seed: 2026
});
test('生成请求的题量', () => {
  assert.ok(quiz.questions.length >= 12, `只生成了 ${quiz.questions.length} 题`);
});
test('覆盖全部七种题型', () => {
  const types = new Set(quiz.questions.map((q) => q.type));
  for (const t of ['single', 'multiple', 'judge', 'fill', 'term', 'short', 'essay']) {
    assert.ok(types.has(t), `缺少题型 ${t}`);
  }
});
test('题目结构合法', () => {
  for (const q of quiz.questions) {
    assert.ok(q.question && typeof q.question === 'string');
    assert.ok(C.TYPE_LABEL[q.type]);
    assert.ok(Array.isArray(q.options));
    assert.ok(typeof q.explanation === 'string');
    if (q.type === 'single') {
      assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length);
      assert.strictEqual(new Set(q.options).size, q.options.length, '选项重复');
    }
    if (q.type === 'multiple') {
      assert.ok(Array.isArray(q.answer) && q.answer.length >= 2);
      for (const i of q.answer) assert.ok(i >= 0 && i < q.options.length);
    }
    if (q.type === 'judge') {
      assert.deepStrictEqual(q.options, ['正确', '错误']);
      assert.ok(q.answer === 0 || q.answer === 1);
    }
    if (q.type === 'fill') {
      assert.ok(String(q.answer).length > 0);
      assert.ok(q.acceptable.includes(q.answer));
    }
    if (['term', 'short', 'essay'].includes(q.type)) {
      assert.ok(String(q.answer).length > 10);
    }
  }
});
test('相同 seed 生成相同题目', () => {
  const again = C.generateQuiz({
    text: SAMPLE,
    types: ['single', 'judge'],
    count: 6,
    seed: 2026
  });
  const first = C.generateQuiz({
    text: SAMPLE,
    types: ['single', 'judge'],
    count: 6,
    seed: 2026
  });
  assert.deepStrictEqual(
    again.questions.map((q) => q.question),
    first.questions.map((q) => q.question)
  );
});
test('知识点过滤只出指定章节', () => {
  const limited = C.generateQuiz({
    text: SAMPLE,
    types: ['term', 'short'],
    count: 4,
    seed: 7,
    knowledgePoints: ['应用']
  });
  assert.ok(limited.questions.length > 0);
  assert.ok(limited.questions.every((q) => q.knowledge_point === '应用'));
});
test('随机组卷按题型数量分配', () => {
  const paper = C.generateQuiz({
    text: SAMPLE,
    types: ['single', 'judge', 'fill'],
    count: 9,
    seed: 3,
    typeCounts: { single: 3, judge: 3, fill: 3 }
  });
  const count = (t) => paper.questions.filter((q) => q.type === t).length;
  assert.strictEqual(count('single'), 3);
  assert.strictEqual(count('judge'), 3);
  assert.strictEqual(count('fill'), 3);
});

console.log('\n[3] 判分');
test('单选判分', () => {
  const q = { type: 'single', options: ['甲', '乙', '丙'], answer: 1 };
  assert.strictEqual(C.gradeQuestion(q, 1).correct, true);
  assert.strictEqual(C.gradeQuestion(q, 0).correct, false);
});
test('多选必须完全一致', () => {
  const q = { type: 'multiple', options: ['a', 'b', 'c', 'd'], answer: [0, 2] };
  assert.strictEqual(C.gradeQuestion(q, [2, 0]).correct, true);
  assert.strictEqual(C.gradeQuestion(q, [0]).correct, false);
  assert.strictEqual(C.gradeQuestion(q, [0, 1, 2]).correct, false);
});
test('判断判分', () => {
  const q = { type: 'judge', options: ['正确', '错误'], answer: 1 };
  assert.strictEqual(C.gradeQuestion(q, 1).correct, true);
  assert.strictEqual(C.gradeQuestion(q, 0).correct, false);
});
test('填空忽略标点、空格、大小写与“答：”前缀', () => {
  const q = { type: 'fill', answer: '线粒体', acceptable: ['线粒体'] };
  assert.strictEqual(C.gradeQuestion(q, ' 线粒体。 ').correct, true);
  assert.strictEqual(C.gradeQuestion(q, '答：线粒体').correct, true);
  assert.strictEqual(C.gradeQuestion(q, '细胞质基质').correct, false);
});
test('填空支持多个可接受答案', () => {
  const q = { type: 'fill', answer: 'ATP', acceptable: ['ATP', '三磷酸腺苷'] };
  assert.strictEqual(C.gradeQuestion(q, '三磷酸腺苷').correct, true);
  assert.strictEqual(C.gradeQuestion(q, 'atp').correct, true);
});
test('主观题返回待手动标记', () => {
  const r = C.gradeQuestion({ type: 'essay', answer: '参考答案' }, '我的作答');
  assert.strictEqual(r.auto, false);
  assert.strictEqual(r.correct, null);
});

console.log('\n[4] 间隔重复');
test('答对时间隔 1→2→4→7→15→30', () => {
  let m = { stage: 0, correct_streak: 0, review_count: 0 };
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const p = C.reviewMistake(m, true, { now: new Date('2026-01-01T00:00:00Z') });
    seen.push(p.interval_days);
    m = Object.assign({}, m, p);
  }
  assert.deepStrictEqual(seen, [1, 2, 4, 7, 15, 30]);
  assert.strictEqual(m.mastered, true);
  assert.strictEqual(m.stage, C.INTERVALS.length - 1);
});
test('答错归零并立即进入复习队列', () => {
  const m = { stage: 4, correct_streak: 4, mastered: true, review_count: 5 };
  const p = C.reviewMistake(m, false, { now: new Date('2026-01-01T00:00:00Z') });
  assert.strictEqual(p.stage, 0);
  assert.strictEqual(p.mastered, false);
  assert.strictEqual(p.correct_streak, 0);
  assert.ok(new Date(p.next_review_at).getTime() <= Date.now());
  assert.strictEqual(C.isDue({ mastered: false }, new Date()), true);
});
test('复习排序：未掌握优先', () => {
  const rows = [
    { id: 'a', mastered: true, next_review_at: '2020-01-01T00:00:00Z' },
    { id: 'b', mastered: false, next_review_at: '2030-01-01T00:00:00Z' }
  ];
  assert.strictEqual(C.sortForReview(rows)[0].id, 'b');
});

console.log('\n[5] 学习工具');
test('思维导图使用标题层级并带概念细节', () => {
  const map = C.buildMindMap({ text: SAMPLE, title: '生物笔记' });
  assert.strictEqual(map.title, '生物笔记');
  const nodes = [];
  const walk = (node) => {
    nodes.push(node);
    for (const c of node.children || []) walk(c);
  };
  walk(map);
  assert.ok(nodes.length >= 12, `导图节点过少：${nodes.length}`);
  assert.ok(nodes.some((n) => n.title === '有氧呼吸'));
  assert.ok(nodes.some((n) => n.kind === 'term' && n.detail && n.detail.length > 6), '缺少带定义的概念节点');
  assert.ok(nodes.some((n) => n.title.startsWith('要点')));
});
test('抽认卡来自定义', () => {
  const cards = C.buildFlashcards(SAMPLE, 10);
  assert.ok(cards.length >= 3);
  assert.ok(cards.some((c) => c.front.includes('细胞呼吸')));
  assert.ok(cards.every((c) => c.back.length > 0));
});
test('章节总结按章节分组且更详细', () => {
  const sum = C.summarize(SAMPLE, { maxPoints: 8, title: '生物笔记' });
  assert.ok(sum.points.length >= 3);
  assert.ok(sum.text.includes('线粒体'));
  assert.ok(sum.sections.length >= 4, '章节数量过少');
  assert.ok(sum.sections.some((s) => s.terms.length > 0), '缺少核心概念');
  assert.ok(sum.sections.some((s) => s.points.length >= 2), '要点不够详细');
  assert.ok(sum.text.includes('核心概念'));
  assert.ok(sum.text.includes('### 要点'));
});

console.log('\n[6] 统计');
test('computeStats 汇总正确', () => {
  const now = new Date();
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  const stats = C.computeStats(
    {
      materials: [{ id: 'm1' }],
      notes: [{ id: 'n1' }],
      mistakes: [
        { id: 'x1', mastered: false, knowledge_point: '有氧呼吸' },
        { id: 'x2', mastered: true, knowledge_point: '无氧呼吸', next_review_at: '2030-01-01T00:00:00Z' }
      ],
      confusions: [{ id: 'c1', mastered: false }],
      records: [
        { type: 'quiz', total_count: 4, correct_count: 3, knowledge_point: '有氧呼吸', created_at: now.toISOString() },
        { type: 'quiz', total_count: 2, correct_count: 1, knowledge_point: '有氧呼吸', created_at: yesterday }
      ],
      learningItems: []
    },
    now
  );
  assert.strictEqual(stats.materials, 1);
  assert.strictEqual(stats.notes, 1);
  assert.strictEqual(stats.mistakes.total, 2);
  assert.strictEqual(stats.mistakes.mastered, 1);
  assert.strictEqual(stats.mistakes.pending, 1);
  assert.strictEqual(stats.confusions.pending, 1);
  assert.strictEqual(stats.quiz.answered, 6);
  assert.strictEqual(stats.quiz.correct, 4);
  assert.strictEqual(stats.quiz.accuracy, 67);
  assert.strictEqual(stats.today.count, 4);
  assert.ok(stats.streak >= 1);
  assert.strictEqual(stats.week.length, 7);
  assert.ok(stats.weakPoints.some((p) => p.name === '有氧呼吸'));
});

console.log('\n[7] 导出与试卷');
test('错题本导出 Markdown', () => {
  const md = C.exportMistakesMarkdown([
    {
      subject: '生物',
      question: '有氧呼吸的主要场所是？',
      my_answer: '细胞质基质',
      correct_answer: '线粒体',
      reason: '记混了场所',
      knowledge_point: '有氧呼吸',
      question_type: 'single',
      created_at: '2026-01-01T00:00:00Z',
      mastered: false,
      review_count: 2,
      next_review_at: '2026-01-03T00:00:00Z'
    }
  ]);
  assert.ok(md.includes('# 易错题本'));
  assert.ok(md.includes('## 生物'));
  assert.ok(md.includes('线粒体'));
  assert.ok(md.includes('单选题'));
});
test('易混淆知识点导出 Markdown', () => {
  const md = C.exportConfusionsMarkdown([
    {
      subject: '生物',
      concepts: [
        { name: '有氧呼吸', desc: '需要氧气' },
        { name: '无氧呼吸', desc: '不需要氧气' }
      ],
      difference: '是否需要氧气',
      mnemonic: '有氧有线粒体',
      pitfalls: '产物容易记混',
      source: '生物笔记',
      mastered: true
    }
  ]);
  assert.ok(md.includes('# 易混淆知识点'));
  assert.ok(md.includes('有氧呼吸 vs 无氧呼吸'));
  assert.ok(md.includes('有氧有线粒体'));
});
test('试卷分值计算', () => {
  const questions = [
    { type: 'single', points: 2 },
    { type: 'essay', points: 10 }
  ];
  const score = C.scoreQuiz(questions, [
    { auto: true, correct: true },
    { auto: false, correct: null }
  ]);
  assert.strictEqual(score.score, 2);
  assert.strictEqual(score.total, 12);
  assert.strictEqual(score.manualTotal, 10);
});
test('normalizeQuestion 清洗 AI 结果', () => {
  const q = C.normalizeQuestion({
    type: '单选题',
    question: '测试题？',
    options: ['A', 'B', 'C'],
    answer: 1,
    explanation: '解析'
  });
  assert.ok(q);
  assert.strictEqual(q.type, 'single');
  assert.strictEqual(q.points, 2);
  assert.strictEqual(C.normalizeQuestion({ type: 'single', question: '', options: [] }), null);
});

console.log(`\n完成：${passed} 项通过${process.exitCode ? '，存在失败' : ''}\n`);
