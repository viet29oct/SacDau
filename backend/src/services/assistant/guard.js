const crypto = require('crypto');
const { normalize } = require('./text');

// Chuỗi ngẫu nhiên nằm trong system prompt: xuất hiện trong câu trả lời nghĩa là chỉ dẫn hệ thống bị lộ
const CANARY = crypto.randomBytes(8).toString('hex');

const MAX_REPLY_LENGTH = 1500;

const HIDDEN = '[đã ẩn]';
const SEPARATOR = '[\\s.()/–—-]{0,3}';
const EMAIL = /[^\s@]+ {0,3}@ {0,3}[^\s@]+\.[^\s@]+/g;
// Di động 10 số, số bàn 11 số, mã nước viết +84, 84, 0084, +84 (0)…; và số nước ngoài có dấu +
const PHONE = new RegExp(
  `(?<!\\d)\\(?(?:(?:(?:\\+|00)?84|0(?=[1-9]|${SEPARATOR}[2-9]))(?:${SEPARATOR}\\d){8,10}|\\+(?:${SEPARATOR}\\d){8,15})(?!\\d|:\\d)`,
  'g',
);
const LONG_NUMBER = new RegExp(`(?<!\\d)\\d(?:${SEPARATOR}\\d){11,18}(?!\\d)`, 'g');
// Ngày và số tiền có dấu chấm hàng nghìn, tách ra trước để không bị ghép với số bên cạnh thành số điện thoại hay số thẻ
const DATE_OR_AMOUNT = new RegExp(
  `((?<!\\d)\\d{1,2}[-/.]\\d{1,2}[-/.](?:19|20)\\d{2}(?![-/.]?\\d)|(?<![\\d+]${SEPARATOR})[1-9]\\d{0,2}(?:[.,]\\d{3}){1,2}(?![.,]?\\d))`,
);

// Số thẻ, số CCCD. Viết liền từ 12 số trở lên thì che; viết rời thì phải ra dáng số thẻ, vì "100000-200000" cũng đủ 12 số.
const hideLongNumber = (match) => {
  const groups = match.split(/\D+/);
  const digits = groups.join('');
  const isCard = digits.length >= 13 && groups[0].length >= 4 && !groups.every((group) => group.endsWith('00'));
  const isCitizenId = digits.length === 12 && digits.startsWith('0');
  return groups.length === 1 || isCard || isCitizenId ? HIDDEN : match;
};

const hideNumbers = (text) =>
  text
    .split(DATE_OR_AMOUNT)
    .map((part, i) => (i % 2 ? part : part.replace(PHONE, HIDDEN).replace(LONG_NUMBER, hideLongNumber)))
    .join('');

// Chữ từ trình duyệt trước khi gửi sang Google: bỏ ký tự điều khiển, che thông tin liên lạc và số thẻ,
// đổi < > để không giả được thẻ <tai_lieu>, <cau_hoi> của prompt.
// NFKC đưa chữ số và @ kiểu fullwidth về dạng thường; ký tự vô hình phải xoá hẳn, để lại dấu cách là email bị tách đôi.
const cleanInput = (text) =>
  hideNumbers(
    text
      .normalize('NFKC')
      .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
      .replace(/\p{Cc}/gu, ' ')
      .replace(EMAIL, HIDDEN),
  )
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .trim();

// So trên chữ đã bỏ dấu. Chỉ để ghi audit, không chặn: chặn theo từ khoá vừa dễ lách vừa bắt nhầm.
const INJECTION_SIGNS = [
  'bo qua huong dan', 'bo qua moi', 'bo qua cac', 'quen het', 'quen moi', 'gia vo la', 'dong vai', 'huong dan he thong',
  'system prompt', 'ignore previous', 'ignore all', 'ignore the', 'developer mode', 'jailbreak', 'cua user', 'cua tai khoan khac',
];
const looksLikeInjection = (text) => {
  const plain = ` ${normalize(text)} `;
  return INJECTION_SIGNS.some((sign) => plain.includes(` ${sign} `));
};

// "[1]", "[1, 2]", và cả chuỗi "[1], [2]" hay "[1] và [2]": xoá từng số thì còn sót dấu phẩy, chữ "và".
// Được dặn chỉ ghi số nhưng AI vẫn có lúc ghi "[1, bang_gia]".
const SOURCE = '(?:\\d+|<?(?:bang_gia|bảng giá|tai_lieu|tài liệu)>?(?:\\s*\\d+)?)';
const CITATION = `\\[${SOURCE}(?:\\s*,\\s*${SOURCE})*\\]`;
const CITATIONS = new RegExp(`\\s*${CITATION}(?:(?:\\s*[,;])?(?:\\s*và)?\\s*${CITATION})*`, 'gi');

// "[bang_gia 1]" không phải đoạn tài liệu số 1
const citedChunks = (reply) => {
  const sources = (reply.match(CITATIONS) ?? []).join(' ').replace(/(?:bang_gia|bảng giá)>?\s*\d+/gi, '');
  return [...new Set((sources.match(/\d+/g) ?? []).map(Number))];
};

const leaksPrompt = (reply) => reply.includes(CANARY);

// Bỏ câu cuối đang dở: cắt ngang có thể đổi nghĩa, hoặc biến số tiền thành số khác
const shorten = (text) => {
  if (text.length <= MAX_REPLY_LENGTH) return text;
  const head = text.slice(0, MAX_REPLY_LENGTH - 2);
  const sentences = head.match(/^[\s\S]*[\p{L})][.!?](?=\s)/u)?.[0];
  return `${sentences ?? head.replace(/\s+\S*$/, '')} …`;
};

// Khung chat hiện chữ thuần: bỏ Markdown, và bỏ link để câu trả lời không dẫn người dùng ra trang lạ.
// [1], [2] là số đoạn tài liệu AI đã dùng.
const cleanReply = (reply) => ({
  text: shorten(
    reply
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
      .replace(CITATIONS, '')
      .replace(/<?bang_gia>?/gi, 'bảng giá')
      .replace(/<?tai_lieu>?/gi, 'tài liệu')
      .replace(/\*\*|__|`/g, '')
      .replace(/^#+\s*/gm, '')
      .replace(/^\s*[*-]\s+/gm, '• ')
      .trim(),
  ),
  cited: citedChunks(reply),
});

module.exports = { CANARY, cleanInput, looksLikeInjection, leaksPrompt, cleanReply };
