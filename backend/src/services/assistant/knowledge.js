const { query } = require('../../db');
const gemini = require('./gemini');
const { normalize } = require('./text');

const TOP_K = 4;
const RRF_K = 60;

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

// Từ đơn và cặp từ liền nhau: tiếng Việt bỏ dấu dễ trùng từ đơn, "rut sung" phân biệt tốt hơn "rut"
const termsOf = (text) => {
  const words = normalize(text).split(' ').filter(Boolean);
  return new Set([...words, ...words.slice(1).map((word, i) => `${words[i]} ${word}`)]);
};

// Từ xuất hiện ở ít đoạn thì nặng điểm hơn
const keywordScores = (question, chunks) => {
  const chunkTerms = chunks.map((chunk) => termsOf(`${chunk.title} ${chunk.content}`));
  const scores = chunks.map(() => 0);
  for (const term of termsOf(question)) {
    const hits = chunkTerms.flatMap((terms, i) => (terms.has(term) ? [i] : []));
    for (const i of hits) scores[i] += Math.log(1 + chunks.length / hits.length);
  }
  return scores;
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
    // Embedding lỗi hoặc hết hạn mức thì còn từ khoá
    const vector = await gemini.embedQuestion(question, deadline).catch(() => null);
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
