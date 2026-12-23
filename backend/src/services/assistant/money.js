// Tìm số tiền trong câu tiếng Việt, để so câu trả lời của AI với kết quả tool (docs/LUONG_NGHIEP_VU.md mục 13)

const SCALES = { k: 1e3, nghìn: 1e3, nghin: 1e3, ngàn: 1e3, ngan: 1e3, triệu: 1e6, trieu: 1e6, tr: 1e6 };
const SCALE = Object.keys(SCALES).join('|');
const CURRENCY = 'đồng(?! hồ)|đ|₫|vnđ|vnd|dong';

// "50k", "1,5 triệu", "4k2", "3 nghìn rưỡi", "4 nghìn 200 đồng"
const SCALED = new RegExp(
  `(?<![\\d.,])(\\d+(?:[.,]\\d+)?)\\s*(${SCALE})(?:(\\d{1,3})(?![\\d\\p{L}])|\\s+(\\d{3})(?=\\s*(?:${CURRENCY})(?!\\p{L})))?(\\s*rưỡi)?(?!\\p{L})`,
  'gu',
);
// "4.200đ", "4 200 đ", "50000 đồng"
const WITH_CURRENCY = new RegExp(`(?<![\\d.,])(\\d{1,3}(?:([., ])\\d{3})(?:\\2\\d{3})*|\\d+)\\s*(?:${CURRENCY})(?!\\p{L})`, 'gu');
// "2.900 / 3.900 / 5.900đ": dấu chấm hàng nghìn mà không ghi đơn vị. "7.142 kWh", "7.142 số điện" là 7 phẩy 142.
const DOTTED = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?![\d.,]*\d)(?!\s*(?:kwh?|mah|km|số|ký|kí)(?!\p{L}))/gu;

const toNumber = (digits) => Number(digits.replace(/[., ]/g, ''));

const scaledValue = ([, number, unit, attached, spaced, half]) => {
  const scale = SCALES[unit];
  // Phần lẻ viết liền sau đơn vị: 4k2 = 4.200, 1tr25 = 1.250.000
  const tail = attached ? (Number(attached) * scale) / 10 ** attached.length : Number(spaced ?? 0);
  return Math.round(Number(number.replace(',', '.')) * scale + tail + (half ? scale / 2 : 0));
};

const moneyIn = (text) => {
  const amounts = [];
  // Cụm đã đọc thì xoá khỏi câu, để "4 nghìn 200 đồng" không bị đọc thêm lần nữa thành 200
  let rest = text.normalize('NFC').toLowerCase().replace(/[\u00a0\u202f\u2009]/g, ' ');
  const take = (pattern, read) => {
    rest = rest.replace(pattern, (...match) => {
      read(match);
      return ' '.repeat(match[0].length);
    });
  };

  let previous = null;
  take(SCALED, (match) => {
    const [whole, , unit] = match;
    const at = match.at(-2);
    const value = scaledValue(match);
    // "1 triệu 680 nghìn" là một số
    const joined = previous && SCALES[unit] < previous.scale && !rest.slice(previous.end, at).trim();
    if (joined) amounts[amounts.length - 1] += value;
    else amounts.push(value);
    previous = { scale: SCALES[unit], end: at + whole.length };
  });
  take(WITH_CURRENCY, (match) => amounts.push(toNumber(match[1])));
  take(DOTTED, (match) => amounts.push(toNumber(match[1])));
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

module.exports = { moneyIn, numbersIn, unknownMoney };
