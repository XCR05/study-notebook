/* =========================================================================
 * server/db/tables.js —— 数据表与 REST 资源的映射
 * ====================================================================== */
'use strict';

const TABLES = [
  'materials',
  'notes',
  'learning_items',
  'study_records',
  'chat_messages',
  'mistake_book',
  'confusion_pairs'
];

// 通用资源：表名 → REST 路径
const TABLE_RESOURCES = {
  materials: 'materials',
  notes: 'notes',
  mistake_book: 'mistakes',
  confusion_pairs: 'confusions',
  chat_messages: 'chat-messages',
  study_records: 'study-records'
};

// 学习内容：kind → REST 路径
const LEARNING_RESOURCES = {
  mindmap: 'mindmaps',
  quiz: 'quizzes',
  summary: 'summaries',
  flashcards: 'flashcards'
};

module.exports = { TABLES, TABLE_RESOURCES, LEARNING_RESOURCES };
