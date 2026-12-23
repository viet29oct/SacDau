// Nạp knowledge/*.md vào bảng kb_chunks cho trợ lý AI (docs/LUONG_NGHIEP_VU.md mục 13).
// Chỉ tạo lại embedding cho đoạn mới hoặc đã sửa; đoạn không còn trong file thì xoá.
// Chưa có GEMINI_API_KEY thì vẫn nạp chữ, có key rồi chạy lại để tạo embedding.
//
// Dùng: npm run kb:load
require('dotenv/config');
const fs = require('fs');
const path = require('path');
const pool = require('../db');
const gemini = require('../services/assistant/gemini');
const { splitMarkdown } = require('../services/assistant/knowledge');

const KNOWLEDGE_DIR = path.resolve(__dirname, '../../knowledge');
const EMBED_TIMEOUT_MS = 30 * 1000;

const readChunks = () =>
  fs
    .readdirSync(KNOWLEDGE_DIR)
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => splitMarkdown(file, fs.readFileSync(path.join(KNOWLEDGE_DIR, file), 'utf8')));

const main = async () => {
  const chunks = readChunks();
  for (const { source, title, content } of chunks) {
    await pool.query(
      `INSERT INTO kb_chunks (source, title, content) VALUES ($1, $2, $3)
       ON CONFLICT (source, title) DO UPDATE
       SET content = EXCLUDED.content, embedding = NULL, embedding_model = NULL, updated_at = now()
       WHERE kb_chunks.content <> EXCLUDED.content`,
      [source, title, content],
    );
  }
  const { rowCount: removed } = await pool.query(
    `DELETE FROM kb_chunks k
     WHERE NOT EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[]) AS f(source, title)
                       WHERE f.source = k.source AND f.title = k.title)`,
    [chunks.map((c) => c.source), chunks.map((c) => c.title)],
  );
  console.log(`Đã nạp ${chunks.length} đoạn, xoá ${removed} đoạn cũ`);

  if (!gemini.isConfigured()) {
    console.log('Chưa có GEMINI_API_KEY: bỏ qua embedding, trợ lý chỉ tìm bằng từ khoá');
    return;
  }
  const { rows: pending } = await pool.query(
    'SELECT id, title, content FROM kb_chunks WHERE embedding IS NULL OR embedding_model IS DISTINCT FROM $1 ORDER BY id',
    [gemini.EMBEDDING_MODEL],
  );
  for (const chunk of pending) {
    const vector = await gemini.embedDocument(chunk, Date.now() + EMBED_TIMEOUT_MS);
    await pool.query('UPDATE kb_chunks SET embedding = $2, embedding_model = $3 WHERE id = $1', [
      chunk.id,
      vector,
      gemini.EMBEDDING_MODEL,
    ]);
  }
  console.log(`Đã tạo embedding cho ${pending.length} đoạn`);
};

main()
  .catch((err) => {
    console.error('Lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
