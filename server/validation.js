/* =========================================================================
 * server/validation.js —— 请求体校验（Zod）
 * 创建与更新分开：更新不使用默认值，避免 PATCH 时把未提交字段重置。
 * ====================================================================== */
'use strict';

const { z } = require('zod');

const id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'id 只能包含字母、数字、下划线和短横线');

const shortText = z.string().max(400);
const longText = (max) => z.string().max(max);

// ------------------------------- 资料 -------------------------------
const materialBase = {
  title: z.string().min(1, '标题不能为空').max(300),
  subject: z.string().max(120),
  chapter: z.string().max(200),
  kind: z.string().max(20),
  content: longText(5_000_000),
  word_count: z.coerce.number().int().min(0).max(100_000_000)
};
const materialCreate = z.object({
  id: id.optional(),
  title: materialBase.title,
  subject: materialBase.subject.default('未分类'),
  chapter: materialBase.chapter.default(''),
  kind: materialBase.kind.default('txt'),
  content: materialBase.content.default(''),
  word_count: materialBase.word_count.default(0)
});
const materialUpdate = z
  .object({
    title: materialBase.title.optional(),
    subject: materialBase.subject.optional(),
    chapter: materialBase.chapter.optional(),
    kind: materialBase.kind.optional(),
    content: materialBase.content.optional(),
    word_count: materialBase.word_count.optional()
  })
  .partial();

// ------------------------------- 笔记 -------------------------------
const noteBase = {
  title: z.string().max(300),
  subject: z.string().max(120),
  chapter: z.string().max(200),
  content: longText(3_000_000)
};
const noteCreate = z.object({
  id: id.optional(),
  title: noteBase.title.default('未命名笔记'),
  subject: noteBase.subject.default(''),
  chapter: noteBase.chapter.default(''),
  content: noteBase.content.default('')
});
const noteUpdate = z
  .object({
    title: noteBase.title.optional(),
    subject: noteBase.subject.optional(),
    chapter: noteBase.chapter.optional(),
    content: noteBase.content.optional()
  })
  .partial();

// ------------------------------ 错题本 ------------------------------
const answerIndex = z.union([z.number().int().min(0), z.array(z.number().int().min(0))]).nullable();
const mistakeBase = {
  subject: z.string().max(120),
  chapter: z.string().max(200),
  knowledge_point: z.string().max(300),
  question_type: z.enum(['single', 'multiple', 'judge', 'fill', 'term', 'short', 'essay']),
  question: z.string().min(1, '题目不能为空').max(20000),
  options: z.array(z.string().max(4000)).max(20),
  answer_index: answerIndex,
  acceptable: z.array(z.string().max(2000)).max(20),
  my_answer: z.string().max(20000),
  correct_answer: z.string().max(20000),
  reason: z.string().max(10000),
  mastered: z.boolean(),
  stage: z.coerce.number().int().min(0).max(10),
  correct_streak: z.coerce.number().int().min(0).max(1000),
  review_count: z.coerce.number().int().min(0).max(100000),
  next_review_at: z.string().max(40).nullable(),
  last_review_at: z.string().max(40).nullable(),
  source: z.string().max(24)
};
const mistakeCreate = z.object({
  id: id.optional(),
  subject: mistakeBase.subject.default('未分类'),
  chapter: mistakeBase.chapter.default(''),
  knowledge_point: mistakeBase.knowledge_point.default(''),
  question_type: mistakeBase.question_type.default('single'),
  question: mistakeBase.question,
  options: mistakeBase.options.default([]),
  answer_index: mistakeBase.answer_index.optional().default(null),
  acceptable: mistakeBase.acceptable.default([]),
  my_answer: mistakeBase.my_answer.default(''),
  correct_answer: mistakeBase.correct_answer.default(''),
  reason: mistakeBase.reason.default(''),
  mastered: mistakeBase.mastered.default(false),
  stage: mistakeBase.stage.default(0),
  correct_streak: mistakeBase.correct_streak.default(0),
  review_count: mistakeBase.review_count.default(0),
  next_review_at: mistakeBase.next_review_at.optional().default(null),
  last_review_at: mistakeBase.last_review_at.optional().default(null),
  source: mistakeBase.source.default('manual')
});
const mistakeUpdate = z
  .object({
    subject: mistakeBase.subject.optional(),
    chapter: mistakeBase.chapter.optional(),
    knowledge_point: mistakeBase.knowledge_point.optional(),
    question_type: mistakeBase.question_type.optional(),
    question: mistakeBase.question.optional(),
    options: mistakeBase.options.optional(),
    answer_index: mistakeBase.answer_index.optional(),
    acceptable: mistakeBase.acceptable.optional(),
    my_answer: mistakeBase.my_answer.optional(),
    correct_answer: mistakeBase.correct_answer.optional(),
    reason: mistakeBase.reason.optional(),
    mastered: mistakeBase.mastered.optional(),
    stage: mistakeBase.stage.optional(),
    correct_streak: mistakeBase.correct_streak.optional(),
    review_count: mistakeBase.review_count.optional(),
    next_review_at: mistakeBase.next_review_at.optional(),
    last_review_at: mistakeBase.last_review_at.optional(),
    source: mistakeBase.source.optional()
  })
  .partial();

// ----------------------------- 易混淆 -----------------------------
const concept = z.object({
  name: z.string().min(1).max(120),
  desc: z.string().max(3000).default('')
});
const confusionBase = {
  subject: z.string().max(120),
  concepts: z.array(concept).min(2, '至少需要两个概念').max(6),
  difference: z.string().max(10000),
  mnemonic: z.string().max(2000),
  pitfalls: z.string().max(10000),
  source: z.string().max(1000),
  mastered: z.boolean()
};
const confusionCreate = z.object({
  id: id.optional(),
  subject: confusionBase.subject.default('未分类'),
  concepts: confusionBase.concepts,
  difference: confusionBase.difference.default(''),
  mnemonic: confusionBase.mnemonic.default(''),
  pitfalls: confusionBase.pitfalls.default(''),
  source: confusionBase.source.default(''),
  mastered: confusionBase.mastered.default(false)
});
const confusionUpdate = z
  .object({
    subject: confusionBase.subject.optional(),
    concepts: confusionBase.concepts.optional(),
    difference: confusionBase.difference.optional(),
    mnemonic: confusionBase.mnemonic.optional(),
    pitfalls: confusionBase.pitfalls.optional(),
    source: confusionBase.source.optional(),
    mastered: confusionBase.mastered.optional()
  })
  .partial();

// ------------------------------ 聊天 ------------------------------
const chatBase = {
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string().max(200000),
  sources: z.array(z.record(z.string(), z.unknown())).max(30),
  mode: z.string().max(24),
  scope: z.string().max(120)
};
const chatCreate = z.object({
  id: id.optional(),
  role: chatBase.role.default('user'),
  content: chatBase.content.default(''),
  sources: chatBase.sources.default([]),
  mode: chatBase.mode.default(''),
  scope: chatBase.scope.default('all')
});
const chatUpdate = z
  .object({
    role: chatBase.role.optional(),
    content: chatBase.content.optional(),
    sources: chatBase.sources.optional(),
    mode: chatBase.mode.optional(),
    scope: chatBase.scope.optional()
  })
  .partial();

// ---------------------------- 学习记录 ----------------------------
const recordBase = {
  type: z.string().max(32),
  knowledge_point: z.string().max(300),
  correct_count: z.coerce.number().int().min(0).max(100000),
  total_count: z.coerce.number().int().min(0).max(100000),
  question_type: z.string().max(32),
  difficulty: z.string().max(16),
  ref_id: z.string().max(64)
};
const recordCreate = z.object({
  id: id.optional(),
  type: recordBase.type.default('quiz'),
  knowledge_point: recordBase.knowledge_point.default(''),
  correct_count: recordBase.correct_count.default(0),
  total_count: recordBase.total_count.default(0),
  question_type: recordBase.question_type.default(''),
  difficulty: recordBase.difficulty.default(''),
  ref_id: recordBase.ref_id.default('')
});
const recordUpdate = z
  .object({
    type: recordBase.type.optional(),
    knowledge_point: recordBase.knowledge_point.optional(),
    correct_count: recordBase.correct_count.optional(),
    total_count: recordBase.total_count.optional(),
    question_type: recordBase.question_type.optional(),
    difficulty: recordBase.difficulty.optional(),
    ref_id: recordBase.ref_id.optional()
  })
  .partial();

// ---------------------------- 学习内容 ----------------------------
const learningBase = {
  title: z.string().min(1).max(400),
  subject: z.string().max(120),
  material_id: z.string().max(64).nullable(),
  knowledge_point: z.string().max(300),
  payload: z.record(z.string(), z.unknown())
};
const learningCreate = z.object({
  id: id.optional(),
  title: learningBase.title,
  subject: learningBase.subject.default(''),
  material_id: learningBase.material_id.optional().default(null),
  knowledge_point: learningBase.knowledge_point.default(''),
  payload: learningBase.payload
});
const learningUpdate = z
  .object({
    title: learningBase.title.optional(),
    subject: learningBase.subject.optional(),
    material_id: learningBase.material_id.optional(),
    knowledge_point: learningBase.knowledge_point.optional(),
    payload: learningBase.payload.optional()
  })
  .partial();

// ------------------------------ 认证 ------------------------------
const loginSchema = z.object({
  password: z.string().min(1, '请输入访问密码').max(200)
});

const aiChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().min(1).max(200000)
      })
    )
    .min(1)
    .max(40),
  model: z.string().max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
  json: z.boolean().optional()
});

module.exports = {
  id,
  schemas: {
    materials: { create: materialCreate, update: materialUpdate },
    notes: { create: noteCreate, update: noteUpdate },
    mistakes: { create: mistakeCreate, update: mistakeUpdate },
    confusions: { create: confusionCreate, update: confusionUpdate },
    'chat-messages': { create: chatCreate, update: chatUpdate },
    'study-records': { create: recordCreate, update: recordUpdate },
    learning: { create: learningCreate, update: learningUpdate },
    login: loginSchema,
    aiChat: aiChatSchema
  }
};
