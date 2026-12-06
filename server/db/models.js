/* =========================================================================
 * server/db/models.js —— Sequelize 数据模型（PostgreSQL）
 * 表名与前端历史数据结构保持一致，避免迁移时改字段名。
 * ====================================================================== */
'use strict';

const { DataTypes } = require('sequelize');

const timestampOptions = {
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
};

function defineModels(sequelize) {
  const materials = sequelize.define(
    'materials',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      title: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '' },
      subject: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '未分类' },
      chapter: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'txt' },
      content: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      word_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    Object.assign({ tableName: 'materials', indexes: [{ fields: ['subject'] }, { fields: ['created_at'] }] }, timestampOptions)
  );

  const notes = sequelize.define(
    'notes',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      title: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '未命名笔记' },
      subject: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '' },
      chapter: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      content: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' }
    },
    Object.assign({ tableName: 'notes', indexes: [{ fields: ['updated_at'] }] }, timestampOptions)
  );

  const learningItems = sequelize.define(
    'learning_items',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      kind: { type: DataTypes.STRING(24), allowNull: false }, // mindmap | quiz | summary | flashcards
      title: { type: DataTypes.STRING(400), allowNull: false, defaultValue: '' },
      subject: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '' },
      material_id: { type: DataTypes.STRING(64), allowNull: true },
      knowledge_point: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '' },
      payload: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} }
    },
    Object.assign(
      {
        tableName: 'learning_items',
        indexes: [{ fields: ['kind'] }, { fields: ['material_id'] }, { fields: ['updated_at'] }]
      },
      timestampOptions
    )
  );

  const studyRecords = sequelize.define(
    'study_records',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      type: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'quiz' },
      knowledge_point: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '' },
      correct_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      total_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      question_type: { type: DataTypes.STRING(32), allowNull: false, defaultValue: '' },
      difficulty: { type: DataTypes.STRING(16), allowNull: false, defaultValue: '' },
      ref_id: { type: DataTypes.STRING(64), allowNull: false, defaultValue: '' }
    },
    Object.assign({ tableName: 'study_records', indexes: [{ fields: ['created_at'] }, { fields: ['knowledge_point'] }] }, timestampOptions)
  );

  const chatMessages = sequelize.define(
    'chat_messages',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      role: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'user' },
      content: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      sources: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      mode: { type: DataTypes.STRING(24), allowNull: false, defaultValue: '' },
      scope: { type: DataTypes.STRING(120), allowNull: false, defaultValue: 'all' }
    },
    Object.assign({ tableName: 'chat_messages', indexes: [{ fields: ['created_at'] }] }, timestampOptions)
  );

  const mistakeBook = sequelize.define(
    'mistake_book',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      subject: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '未分类' },
      chapter: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      knowledge_point: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '' },
      question_type: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'single' },
      question: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      options: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      answer_index: { type: DataTypes.JSONB, allowNull: true },
      acceptable: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      my_answer: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      correct_answer: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      reason: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      mastered: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      stage: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      correct_streak: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      review_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      next_review_at: { type: DataTypes.DATE, allowNull: true },
      last_review_at: { type: DataTypes.DATE, allowNull: true },
      source: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'manual' }
    },
    Object.assign(
      {
        tableName: 'mistake_book',
        indexes: [{ fields: ['mastered'] }, { fields: ['next_review_at'] }, { fields: ['subject'] }]
      },
      timestampOptions
    )
  );

  const confusionPairs = sequelize.define(
    'confusion_pairs',
    {
      id: { type: DataTypes.STRING(64), primaryKey: true },
      subject: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '未分类' },
      concepts: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      difference: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      mnemonic: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      pitfalls: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      source: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      mastered: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
    },
    Object.assign({ tableName: 'confusion_pairs', indexes: [{ fields: ['subject'] }] }, timestampOptions)
  );

  return { materials, notes, learning_items: learningItems, study_records: studyRecords, chat_messages: chatMessages, mistake_book: mistakeBook, confusion_pairs: confusionPairs };
}

module.exports = { defineModels };
