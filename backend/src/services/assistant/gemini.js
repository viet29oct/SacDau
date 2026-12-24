const { setTimeout: sleep } = require('timers/promises');
const { AppError } = require('../../utils/http');
const { logger } = require('../../logger');

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Vector trong kb_chunks chỉ so được với vector cùng model, đổi model phải chạy lại npm run kb:load
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIMENSIONS = 768;
const RETRY_STATUS = new Set([500, 502, 503]);
// Đo 24/12/2026 trên gói miễn phí: lượt thường mất khoảng 1 giây, nhưng 8 trong 18 lượt kẹt 4-11 giây ở phía Google
const BACKUP_AFTER_MS = 1500;

const isConfigured = () => Boolean(process.env.GEMINI_API_KEY);
const modelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

const unavailable = () =>
  new AppError(503, 'ASSISTANT_UNAVAILABLE', 'Trợ lý AI chưa trả lời được lúc này, vui lòng thử lại sau');

const post = async (path, body, deadline, cancelled) => {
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
        signal: AbortSignal.any([AbortSignal.timeout(remaining), cancelled].filter(Boolean)),
      });
      data = await res.json();
    } catch (err) {
      if (!cancelled?.aborted) logger.warn({ path, err: err.message }, 'Không gọi được Gemini');
      throw unavailable();
    }
    if (res.ok) return data;

    // 429 không thử lại: hết hạn mức thì gọi thêm chỉ tốn thời gian, frontend có bộ luật trả lời thay
    if (attempt === 1 && RETRY_STATUS.has(res.status)) {
      await sleep(400 + Math.random() * 400);
      continue;
    }
    logger.warn({ path, status: res.status, error: String(data?.error?.message ?? '').slice(0, 300) }, 'Gemini báo lỗi');
    throw unavailable();
  }
};

// Lượt kẹt và lượt nhanh không đi theo nhau, nên quá 1,5 giây thì gửi thêm một lượt y hệt và lấy cái về trước.
// Lượt đầu lỗi trước mốc đó thì báo lỗi luôn, kẻo hết hạn mức mà vẫn gọi thêm.
const postWithBackup = async (path, body, deadline) => {
  const cancel = new AbortController();
  const send = () => post(path, body, deadline, cancel.signal);
  const first = send();
  try {
    const tooSlow = await Promise.race([first.then(() => false), sleep(BACKUP_AFTER_MS, true, { signal: cancel.signal })]);
    return await (tooSlow ? Promise.any([first, send()]) : first);
  } catch (err) {
    throw err instanceof AggregateError ? err.errors[0] : err;
  } finally {
    cancel.abort();
  }
};

// store: false để Google không giữ hội thoại; đổi lại mỗi vòng phải gửi đủ các step trước đó.
// max_output_tokens tính cả phần suy nghĩ, nên để rộng hơn nhiều so với câu trả lời 1-4 câu.
const createInteraction = ({ system, input, tools, toolChoice, deadline }) =>
  postWithBackup(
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
