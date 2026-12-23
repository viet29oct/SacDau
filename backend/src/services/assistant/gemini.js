const { AppError } = require('../../utils/http');
const { logger } = require('../../logger');

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Vector trong kb_chunks chỉ so được với vector cùng model, đổi model phải chạy lại npm run kb:load
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIMENSIONS = 768;
const RETRY_STATUS = new Set([500, 502, 503]);

const isConfigured = () => Boolean(process.env.GEMINI_API_KEY);
const modelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

const unavailable = () =>
  new AppError(503, 'ASSISTANT_UNAVAILABLE', 'Trợ lý AI chưa trả lời được lúc này, vui lòng thử lại sau');

const post = async (path, body, deadline) => {
  if (!isConfigured()) throw unavailable();
  for (let attempt = 1; ; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      logger.warn({ path }, 'Gemini quá thời gian chờ');
      throw unavailable();
    }
    let res;
    let data;
    try {
      res = await fetch(`${BASE_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(remaining),
      });
      data = await res.json();
    } catch (err) {
      logger.warn({ path, err: err.message }, 'Không gọi được Gemini');
      throw unavailable();
    }
    if (res.ok) return data;

    // 429 không thử lại: hết hạn mức thì gọi thêm chỉ tốn thời gian, frontend có bộ luật trả lời thay
    if (attempt === 1 && RETRY_STATUS.has(res.status)) {
      await new Promise((resolve) => setTimeout(resolve, 400 + Math.random() * 400));
      continue;
    }
    logger.warn({ path, status: res.status, error: String(data?.error?.message ?? '').slice(0, 300) }, 'Gemini báo lỗi');
    throw unavailable();
  }
};

// store: false để Google không giữ hội thoại; đổi lại mỗi vòng phải gửi đủ các step trước đó.
// max_output_tokens tính cả phần suy nghĩ, nên để rộng hơn nhiều so với câu trả lời 1-4 câu.
const createInteraction = ({ system, input, tools, toolChoice, deadline }) =>
  post(
    '/interactions',
    {
      model: modelName(),
      store: false,
      system_instruction: system,
      input,
      tools,
      generation_config: { tool_choice: toolChoice, thinking_level: 'low', max_output_tokens: 3000 },
    },
    deadline,
  );

const embed = async (text, deadline) => {
  const data = await post(
    `/models/${EMBEDDING_MODEL}:embedContent`,
    { content: { parts: [{ text }] }, output_dimensionality: EMBEDDING_DIMENSIONS },
    deadline,
  );
  const values = data?.embedding?.values;
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
    logger.warn({ length: values?.length }, 'Gemini trả embedding sai kích thước');
    throw unavailable();
  }
  return values;
};

// gemini-embedding-2 nhận loại tác vụ qua tiền tố trong chữ, câu hỏi và tài liệu phải đúng cặp này
const embedQuestion = (question, deadline) => embed(`task: question answering | query: ${question}`, deadline);
const embedDocument = ({ title, content }, deadline) => embed(`title: ${title} | text: ${content}`, deadline);

module.exports = { EMBEDDING_MODEL, isConfigured, unavailable, createInteraction, embedQuestion, embedDocument };
