/* eslint-disable camelcase */

// Kho tài liệu của trợ lý AI (docs/LUONG_NGHIEP_VU.md mục 13), nạp từ knowledge/*.md bằng npm run kb:load.
// embedding để NULL được: chưa có key hoặc hết hạn mức thì vẫn tìm bằng từ khoá.

exports.up = (pgm) => {
  pgm.createTable('kb_chunks', {
    id: 'id',
    source: { type: 'text', notNull: true },
    title: { type: 'text', notNull: true },
    content: { type: 'text', notNull: true },
    embedding: { type: 'real[]' },
    embedding_model: { type: 'text' },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('kb_chunks', 'kb_chunks_source_title_key', { unique: ['source', 'title'] });
};

exports.down = (pgm) => {
  pgm.dropTable('kb_chunks');
};
