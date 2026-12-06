-- =============================================================================
-- 学习笔记本 · PostgreSQL 建表脚本
-- 生产环境二选一：
--   1) 让应用启动时自动 sequelize.sync()（DB_SYNC=true）
--   2) 在云数据库 SQL 控制台执行本文件（推荐，结构更可控）
-- =============================================================================

CREATE TABLE IF NOT EXISTS materials (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(300) NOT NULL DEFAULT '',
  subject VARCHAR(120) NOT NULL DEFAULT '未分类',
  chapter VARCHAR(200) NOT NULL DEFAULT '',
  kind VARCHAR(20) NOT NULL DEFAULT 'txt',
  content TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_materials_subject ON materials (subject);
CREATE INDEX IF NOT EXISTS idx_materials_created ON materials (created_at);

CREATE TABLE IF NOT EXISTS notes (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(300) NOT NULL DEFAULT '未命名笔记',
  subject VARCHAR(120) NOT NULL DEFAULT '',
  chapter VARCHAR(200) NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes (updated_at);

CREATE TABLE IF NOT EXISTS learning_items (
  id VARCHAR(64) PRIMARY KEY,
  kind VARCHAR(24) NOT NULL,
  title VARCHAR(400) NOT NULL DEFAULT '',
  subject VARCHAR(120) NOT NULL DEFAULT '',
  material_id VARCHAR(64),
  knowledge_point VARCHAR(300) NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learning_kind ON learning_items (kind);
CREATE INDEX IF NOT EXISTS idx_learning_material ON learning_items (material_id);
CREATE INDEX IF NOT EXISTS idx_learning_updated ON learning_items (updated_at);

CREATE TABLE IF NOT EXISTS study_records (
  id VARCHAR(64) PRIMARY KEY,
  type VARCHAR(32) NOT NULL DEFAULT 'quiz',
  knowledge_point VARCHAR(300) NOT NULL DEFAULT '',
  correct_count INTEGER NOT NULL DEFAULT 0,
  total_count INTEGER NOT NULL DEFAULT 0,
  question_type VARCHAR(32) NOT NULL DEFAULT '',
  difficulty VARCHAR(16) NOT NULL DEFAULT '',
  ref_id VARCHAR(64) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_records_created ON study_records (created_at);
CREATE INDEX IF NOT EXISTS idx_records_kp ON study_records (knowledge_point);

CREATE TABLE IF NOT EXISTS chat_messages (
  id VARCHAR(64) PRIMARY KEY,
  role VARCHAR(16) NOT NULL DEFAULT 'user',
  content TEXT NOT NULL DEFAULT '',
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  mode VARCHAR(24) NOT NULL DEFAULT '',
  scope VARCHAR(120) NOT NULL DEFAULT 'all',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages (created_at);

CREATE TABLE IF NOT EXISTS mistake_book (
  id VARCHAR(64) PRIMARY KEY,
  subject VARCHAR(120) NOT NULL DEFAULT '未分类',
  chapter VARCHAR(200) NOT NULL DEFAULT '',
  knowledge_point VARCHAR(300) NOT NULL DEFAULT '',
  question_type VARCHAR(24) NOT NULL DEFAULT 'single',
  question TEXT NOT NULL DEFAULT '',
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_index JSONB,
  acceptable JSONB NOT NULL DEFAULT '[]'::jsonb,
  my_answer TEXT NOT NULL DEFAULT '',
  correct_answer TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  mastered BOOLEAN NOT NULL DEFAULT FALSE,
  stage INTEGER NOT NULL DEFAULT 0,
  correct_streak INTEGER NOT NULL DEFAULT 0,
  review_count INTEGER NOT NULL DEFAULT 0,
  next_review_at TIMESTAMPTZ,
  last_review_at TIMESTAMPTZ,
  source VARCHAR(24) NOT NULL DEFAULT 'manual',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mistake_mastered ON mistake_book (mastered);
CREATE INDEX IF NOT EXISTS idx_mistake_next ON mistake_book (next_review_at);
CREATE INDEX IF NOT EXISTS idx_mistake_subject ON mistake_book (subject);

CREATE TABLE IF NOT EXISTS confusion_pairs (
  id VARCHAR(64) PRIMARY KEY,
  subject VARCHAR(120) NOT NULL DEFAULT '未分类',
  concepts JSONB NOT NULL DEFAULT '[]'::jsonb,
  difference TEXT NOT NULL DEFAULT '',
  mnemonic TEXT NOT NULL DEFAULT '',
  pitfalls TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  mastered BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_confusion_subject ON confusion_pairs (subject);
