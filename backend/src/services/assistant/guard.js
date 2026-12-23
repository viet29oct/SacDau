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

const toNumber = (digits) => Number(digits.replace(/[.,]/g, ''));
const UNITS = { k: 1000, nghìn: 1000, ngàn: 1000, tr: 1000000, triệu: 1000000 };

// Số tiền trong câu: "4.200đ", "50k", "50 nghìn", và số có dấu chấm hàng nghìn không ghi đơn vị
// ("2.900 / 3.900 / 5.900đ"). Bỏ số đi với kWh, kW: "7.142 kWh" là 7 phẩy 142.
const moneyIn = (text) => {
  const amounts = [];
  const plain = text.normalize('NFC').toLowerCase();
  for (const match of plain.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đồng|đ|₫|vnđ|vnd)(?!\p{L})/gu)) {
    amounts.push(toNumber(match[1]));
  }
  for (const match of plain.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(k|nghìn|ngàn|triệu|tr)(?!\p{L})/gu)) {
    amounts.push(Math.round(Number(match[1].replace(',', '.')) * UNITS[match[2]]));
  }
  for (const match of plain.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?![\d.,]*\d)(?!\s*kwh?(?!\p{L}))/gu)) {
    amounts.push(toNumber(match[1]));
  }
  return amounts;
};

const numbersIn = (value) => {
  if (typeof value === 'number') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(numbersIn);
  return [];
};

// Lệch 1% vẫn nhận: AI hay làm tròn "khoảng 151.000đ" từ 151.200đ
const isKnown = (amount, known) => amount === 0 || known.some((value) => Math.abs(value - amount) <= Math.abs(value) * 0.01);
const unknownMoney = (reply, known) => moneyIn(reply).filter((amount) => !isKnown(amount, known));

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

module.exports = { CANARY, cleanInput, looksLikeInjection, moneyIn, numbersIn, unknownMoney, leaksPrompt, cleanReply };
