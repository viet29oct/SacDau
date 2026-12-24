const { query } = require('../../db');
const gemini = require('./gemini');
const { normalize } = require('./text');

const TOP_K = 4;
const RRF_K = 60;
// Embedding thường mất 0,3-0,7 giây. Treo thì bỏ qua để dùng từ khoá, phần giờ còn lại dành cho AI trả lời
const EMBED_TIMEOUT_MS = 1200;

// Mỗi mục ## là một đoạn; phần trước ## đầu tiên là ghi chú cho người viết, không nạp
const splitMarkdown = (source, markdown) =>
  markdown
    .replace(/\r\n/g, '\n')
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const [title, ...body] = part.split('\n');
      return { source, title: title.trim(), content: body.join('\n').trim() };
    });

// Từ đệm đứng một mình thì đoạn nào cũng có, chỉ tính khi nằm trong cặp từ ("bao nhieu")
const FILLERS = new Set(
  'thi sao co khong ko la gi the nao duoc dc ma va bi roi minh toi cho o bao nhieu lam de'.split(' '),
);

// Từ đơn và cặp từ liền nhau: tiếng Việt bỏ dấu dễ trùng từ đơn, "rut sung" phân biệt tốt hơn "rut"
const termsOf = (text) => {
  const words = normalize(text).split(' ').filter(Boolean);
  return new Set([
    ...words.filter((word) => !FILLERS.has(word)),
    ...words.slice(1).map((word, i) => `${words[i]} ${word}`),
  ]);
};

// Từ xuất hiện ở ít đoạn thì nặng điểm hơn, trúng tiêu đề tính gấp đôi. Chia theo độ dài vì đoạn dài trúng nhiều từ
// hơn chỉ do dài; 0.25/0.75 là mức hay dùng của BM25.
const keywordScores = (question, chunks) => {
  const titleTerms = chunks.map((chunk) => termsOf(chunk.title));
  const chunkTerms = chunks.map((chunk) => termsOf(`${chunk.title} ${chunk.content}`));
  const averageSize = chunkTerms.reduce((sum, terms) => sum + terms.size, 0) / chunks.length;
  const scores = chunks.map(() => 0);
  for (const term of termsOf(question)) {
    const hits = chunkTerms.flatMap((terms, i) => (terms.has(term) ? [i] : []));
    for (const i of hits) scores[i] += Math.log(1 + chunks.length / hits.length) * (titleTerms[i].has(term) ? 2 : 1);
  }
  return scores.map((score, i) => score / (0.25 + (0.75 * chunkTerms[i].size) / averageSize));
};

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

const rankOf = (scores) => {
  const order = scores.map((score, i) => ({ score, i })).sort((a, b) => b.score - a.score);
  const ranks = [];
  // Đoạn không khớp từ nào thì không được cộng điểm theo thứ tự nạp
  order.forEach(({ score, i }, rank) => {
    ranks[i] = score > 0 ? rank : Infinity;
  });
  return ranks;
};

// Ghép hai cách tìm theo thứ hạng (reciprocal rank fusion) vì điểm từ khoá và độ giống không cùng thang
const searchKnowledge = async (question, deadline) => {
  const { rows: chunks } = await query('SELECT id, title, content, embedding, embedding_model FROM kb_chunks ORDER BY id');
  if (chunks.length === 0) return [];

  const rankings = [rankOf(keywordScores(question, chunks))];
  if (chunks.every((chunk) => chunk.embedding && chunk.embedding_model === gemini.EMBEDDING_MODEL)) {
    // Embedding lỗi, treo hoặc hết hạn mức thì còn từ khoá
    const embedDeadline = Math.min(deadline, Date.now() + EMBED_TIMEOUT_MS);
    const vector = await gemini.embedQuestion(question, embedDeadline).catch(() => null);
    if (vector) rankings.push(rankOf(chunks.map((chunk) => dot(vector, chunk.embedding))));
  }
  return chunks
    .map((chunk, i) => ({
      title: chunk.title,
      content: chunk.content,
      score: rankings.reduce((sum, ranks) => sum + 1 / (RRF_K + ranks[i]), 0),
    }))
    .filter((chunk) => chunk.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);
};

module.exports = { splitMarkdown, searchKnowledge };
