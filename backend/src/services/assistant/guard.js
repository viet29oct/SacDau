const crypto = require('crypto');
const { normalize } = require('./text');

// Chuỗi ngẫu nhiên nằm trong system prompt: xuất hiện trong câu trả lời nghĩa là chỉ dẫn hệ thống bị lộ
const CANARY = crypto.randomBytes(8).toString('hex');

const MAX_REPLY_LENGTH = 1500;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const PHONE = /(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,9}(?!\d)/g;
const CARD_NUMBER = /(?<!\d)\d(?:[\s-]?\d){11,18}(?!\d)/g;

// Chữ từ trình duyệt trước khi gửi sang Google: bỏ ký tự điều khiển, che thông tin liên lạc và số thẻ,
// đổi < > để không giả được thẻ <tai_lieu>, <cau_hoi> của prompt.
const cleanInput = (text) =>
  text
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(EMAIL, '[đã ẩn]')
    .replace(CARD_NUMBER, '[đã ẩn]')
    .replace(PHONE, '[đã ẩn]')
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

const leaksPrompt = (reply) => reply.includes(CANARY);

// Khung chat hiện chữ thuần: bỏ Markdown, và bỏ link để câu trả lời không dẫn người dùng ra trang lạ.
// [1], [2] là số đoạn tài liệu AI đã dùng.
const cleanReply = (reply) => ({
  text: reply
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .trim()
    .slice(0, MAX_REPLY_LENGTH),
  cited: [...new Set([...reply.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap((m) => m[1].split(',').map(Number)))],
});

module.exports = { CANARY, cleanInput, looksLikeInjection, leaksPrompt, cleanReply };
