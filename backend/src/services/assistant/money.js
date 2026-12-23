// Tìm số tiền trong câu tiếng Việt, để so câu trả lời của AI với kết quả tool (docs/LUONG_NGHIEP_VU.md mục 13)

const SCALES = { k: 1e3, nghìn: 1e3, nghin: 1e3, ngàn: 1e3, ngan: 1e3, triệu: 1e6, trieu: 1e6, tr: 1e6 };
const SCALE = Object.keys(SCALES).join('|');
const CURRENCY = 'đồng(?! hồ)|đ|₫|vnđ|vnd|dong';
const GROUPED = '\\d{1,3}(?:[., ]\\d{3})+';

// "50k", "1,5 triệu", "4k2", "3 nghìn rưỡi", "4 nghìn 200 đồng"
const SCALED = new RegExp(
  `(?<![\\d.,])(\\d+(?:[.,]\\d+)?)\\s*(${SCALE})(?:(\\d{1,3})(?![\\d\\p{L}])|\\s+(\\d{3})(?=\\s*(?:${CURRENCY})(?!\\p{L})))?(\\s*rưỡi)?(?!\\p{L})`,
  'gu',
);
// "4.200đ", "4 200 đ", "50000 đồng"
const WITH_CURRENCY = new RegExp(`(?<![\\d.,])(\\d{1,3}(?:([., ])\\d{3})(?:\\2\\d{3})*|\\d+)\\s*(?:${CURRENCY})(?!\\p{L})`, 'gu');
// "VND 3500"
const AFTER_CURRENCY = new RegExp(`(?:vnđ|vnd|₫)\\s*(${GROUPED}|\\d+)(?!\\d)`, 'gu');
// "2.900 / 3.900 / 5.900đ": dấu chấm hàng nghìn mà không ghi đơn vị. "7.142 kWh", "7.142 số điện" là 7 phẩy 142.
const DOTTED = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?![\d.,]*\d)(?!\s*(?:kwh?|mah|km|số|ký|kí)(?!\p{L}))/gu;

// "/kWh", "mỗi kWh", "một số điện"
const PER_KWH = '(?:\\/|(?:cho |trên )?(?:mỗi|một|1)(?!\\d))\\s*(?:kwh?(?!\\p{L})|(?:số|ký|kí)(?=\\s+điện|\\s*(?:[.,;:!?)]|$)))';
const BEFORE_PER_KWH = new RegExp(`(?<![\\d.,])(${GROUPED}|\\d{3,})(?=\\s*${PER_KWH})`, 'gu');
const THEN_PER_KWH = new RegExp(`^\\s*(?:${CURRENCY})?\\s*${PER_KWH}`, 'u');
const PER_KWH_THEN =
  /(?:mỗi|một|(?<!\d)1)\s*kwh(?:[\s:]|là|giá|có|khoảng|chỉ|tốn|hết|giờ|khung|thấp|cao|bình|thường|điểm|lúc|này|hiện)*$/u;
const COMPARES = /hơn|chênh|lệch|cách nhau|thêm|giảm|tăng|bớt|tiết kiệm/u;

const DIGIT_WORDS = {
  không: 0, một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, lăm: 5, nhăm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9,
};
const UNIT_WORDS = { mười: 10, mươi: 10, chục: 10, trăm: 100, nghìn: 1e3, ngàn: 1e3, triệu: 1e6 };
const stripAccents = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Tài xế hay gõ không dấu
const withPlain = (words) => ({ ...Object.fromEntries(Object.entries(words).map(([w, v]) => [stripAccents(w), v])), ...words });
const DIGITS = withPlain(DIGIT_WORDS);
const UNITS = withPlain(UNIT_WORDS);
const JOINERS = new Set(['linh', 'lẻ']);
const HALF = new Set(['rưỡi', 'ruoi']);
const NUMBER_WORD = [...Object.keys(DIGITS), ...Object.keys(UNITS), ...JOINERS, ...HALF].join('|');
// "ba nghìn rưỡi", "3 nghìn năm trăm", "một trăm hai mươi nghìn"
const IN_WORDS = new RegExp(`(?<![\\d.,\\p{L}])(?:\\d{1,3}|${NUMBER_WORD})(?:\\s+(?:${NUMBER_WORD}))+(?!\\p{L})`, 'gu');
const NOT_MONEY_NEXT = /^\s*(?:mah|km|kwh|lượt|lần|người|xe|trạm|trụ|cổng|phút)(?!\p{L})/u;
// "ba nghìn hai" là 3.200 khi hết ý ở đó, còn "50 nghìn hai lần" thì "hai" là số lần
const TAIL_ENDS = new RegExp(`^\\s*(?:[.,;:!?)/]|$|(?:một|mỗi|cho|${CURRENCY})(?!\\p{L}))`, 'u');

const toNumber = (digits) => Number(digits.replace(/[., ]/g, ''));

const scaledValue = ([, number, unit, attached, spaced, half]) => {
  const scale = SCALES[unit];
  // Phần lẻ viết liền sau đơn vị: 4k2 = 4.200, 1tr25 = 1.250.000
  const tail = attached ? (Number(attached) * scale) / 10 ** attached.length : Number(spaced ?? 0);
  return Math.round(Number(number.replace(',', '.')) * scale + tail + (half ? scale / 2 : 0));
};

const wordsValue = (words) => {
  let total = 0;
  let group = 0;
  let digit = null;
  let unit = 10;
  // Chữ số đứng ngay sau hàng nào thì thuộc hàng dưới liền kề: "trăm hai" là 120, "nghìn hai" ở cuối là 1.200
  const settle = (atEnd) => {
    if (digit === null) return;
    if (unit >= 1000 && atEnd) total += (digit * unit) / 10;
    else group += digit * (unit === 100 ? 10 : 1);
    digit = null;
  };
  for (const word of words) {
    const size = UNITS[word];
    if (size >= 1000) {
      settle(false);
      total += (group || 1) * size;
      group = 0;
      unit = size;
    } else if (size) {
      group += (digit ?? 1) * size;
      digit = null;
      unit = size;
    } else if (HALF.has(word)) {
      settle(false);
      if (unit >= 1000) total += unit / 2;
      else group += unit / 2;
    } else if (JOINERS.has(word)) unit = 10;
    else digit = DIGITS[word] ?? Number(word);
  }
  settle(true);
  return total + group;
};

const isScaleWord = (word) => UNITS[word] >= 1000;

// Trả về { amount, end } hoặc null nếu cụm chữ số này không phải tiền
const readWords = (phrase, start, source) => {
  const words = phrase.split(/\s+/);
  let end = start + phrase.length;
  const dropLast = () => {
    end -= words.pop().length;
    while (/\s/.test(source[end - 1])) end -= 1;
  };
  // "ba nghìn một kWh": "một" thuộc về kWh
  if (words.at(-1) === 'một' || words.at(-1) === 'mot') dropLast();
  if (words.at(-1) in DIGITS && isScaleWord(words.at(-2)) && !TAIL_ENDS.test(source.slice(end))) dropLast();

  const after = source.slice(end);
  const isMoney = words.some(isScaleWord) || (words.some((w) => UNITS[w] === 100) && new RegExp(`^\\s*(?:${CURRENCY})(?!\\p{L})`, 'u').test(after));
  // Không có chữ số nào viết bằng chữ ("50 nghìn") thì để SCALED đọc
  if (!isMoney || NOT_MONEY_NEXT.test(after) || !words.some((w) => w in DIGITS || UNITS[w] === 10)) return null;
  return { amount: wordsValue(words), end };
};

// Mỗi số tiền kèm hai dấu hiệu: là giá một kWh, là phần chênh lệch
const readMoney = (text) => {
  const source = text.normalize('NFC').toLowerCase().replace(/[\u00a0\u202f\u2009]/g, ' ');
  const found = [];
  // Cụm đã đọc thì xoá khỏi câu, để "4 nghìn 200 đồng" không bị đọc thêm lần nữa thành 200
  let rest = source;
  const take = (pattern, read) => {
    rest = rest.replace(pattern, (...match) => {
      const start = match.findLast((part) => typeof part === 'number');
      const end = read(match, start) ?? start + match[0].length;
      return ' '.repeat(end - start) + match[0].slice(end - start);
    });
  };
  const add = (amount, start, end) => found.push({ amount, start, end });

  take(IN_WORDS, ([phrase], start) => {
    const read = readWords(phrase, start, source);
    if (!read) return start;
    add(read.amount, start, read.end);
    return read.end;
  });
  let previous = null;
  take(SCALED, (match, start) => {
    const end = start + match[0].length;
    const scale = SCALES[match[2]];
    // "1 triệu 680 nghìn" là một số
    if (previous && scale < previous.scale && !source.slice(previous.end, start).trim()) {
      const last = found.at(-1);
      last.amount += scaledValue(match);
      last.end = end;
    } else add(scaledValue(match), start, end);
    previous = { scale, end };
  });
  for (const pattern of [WITH_CURRENCY, AFTER_CURRENCY, BEFORE_PER_KWH, DOTTED]) {
    take(pattern, (match, start) => {
      add(toNumber(match[1]), start, start + match[0].length);
    });
  }

  return found.map(({ amount, start, end }) => ({
    amount,
    perKwh: THEN_PER_KWH.test(source.slice(end)) || PER_KWH_THEN.test(source.slice(Math.max(0, start - 60), start)),
    compares: COMPARES.test(source.slice(Math.max(0, start - 60), end + 40)),
  }));
};

const moneyIn = (text) => readMoney(text).map(({ amount }) => amount);

// Tài xế viết tắt hơn AI: "nạp 50000", "sạc 50 được mấy số". Đọc thừa ở đây không sao, chỉ là số tài xế đã nêu.
const NOT_THOUSANDS = '(?!\\s*(?:%|:|\\/|kwh?|mah|km|h|giờ|phút|tiếng|số|ngày|lần|trạm|trụ|cổng)(?!\\p{L}))';
const PLAIN_NUMBER = new RegExp(`(?<![\\d.,])(?:${GROUPED}|\\d{4,})(?!\\d)`, 'gu');
const SHORT_NUMBER = new RegExp(`(?<![\\d.,])[1-9]\\d{1,2}(?![\\d.,]*\\d)${NOT_THOUSANDS}`, 'giu');
const statedMoney = (text) => [
  ...moneyIn(text),
  ...(text.match(PLAIN_NUMBER) ?? []).map(toNumber),
  ...(text.match(SHORT_NUMBER) ?? []).map((digits) => Number(digits) * 1000),
];

// Field tiền trong kết quả tool. Số phút, số kWh nằm cạnh đó không được tính là tiền.
const MONEY_FIELDS = {
  pricePerKwh: 'prices', pricePerKwhNow: 'prices',
  priceGap: 'gaps', costGap: 'gaps',
  costVnd: 'totals', idleFee: 'totals', idleFeePerMinute: 'totals', idleFeeCapPerSession: 'totals', minTopup: 'totals',
  maxTopupPerTime: 'totals', maxWalletBalance: 'totals', minBalance: 'totals', defaultChargeAmount: 'totals', minChargeAmount: 'totals',
};

const moneyFromTool = (result, args) => {
  const money = { prices: [], gaps: [], totals: [] };
  const walk = (value, kind) => {
    if (typeof value === 'number') money[kind]?.push(value);
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, child]) => walk(child, MONEY_FIELDS[key] ?? kind));
  };
  walk(result);
  // estimate_charge trả lại đúng amountVnd mà AI đưa vào. Số cỡ giá một kWh thì bỏ, kẻo AI bịa giá rồi tự hợp thức hoá.
  const biggestPrice = Math.max(0, ...money.prices);
  money.totals = money.totals.filter((amount) => amount !== args?.amountVnd || amount > biggestPrice);
  return money;
};

const near = (amount, tolerance) => (value) => Math.abs(value - amount) <= Math.abs(value) * tolerance;

// known: { stated, prices, gaps, totals }. Tổng tiền lệch 1% vẫn nhận vì AI hay làm tròn "khoảng 151.000đ" từ 151.200đ;
// giá một kWh thì phải đúng.
const unknownMoney = (reply, known) =>
  readMoney(reply)
    .filter(({ amount, perKwh, compares }) => {
      if (perKwh) return ![...known.stated, ...known.prices, ...(compares ? known.gaps : [])].some(near(amount, 0));
      return amount !== 0 && ![...known.stated, ...known.prices, ...known.totals, ...(compares ? known.gaps : [])].some(near(amount, 0.01));
    })
    .map(({ amount }) => amount);

module.exports = { moneyIn, statedMoney, moneyFromTool, unknownMoney };
