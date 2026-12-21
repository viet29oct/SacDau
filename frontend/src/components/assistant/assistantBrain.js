// Trợ lý SacDau: chỉ trả lời trong phạm vi trạm sạc của web, không gọi AI bên ngoài.
//
// classify() trả về 1 trong 3 kết quả:
//   { type: 'answer', intent }   câu hỏi rõ ràng thuộc 1 chủ đề của web
//   { type: 'clarify', intent? } có dấu hiệu đúng lĩnh vực nhưng chưa rõ ý, hỏi lại
//   { type: 'refuse' }           ngoài lĩnh vực, không trả lời
//
// Thứ tự kiểm tra:
//   1. Có chủ đề ngoài lề (thời tiết, giá vàng, lập trình…) -> từ chối cả câu, kể cả khi
//      câu đó có nhắc tới trạm sạc, để không bị "gài" kiểu "giá sạc và giá vàng".
//   2. Từ khoá mạnh (chỉ trạm sạc mới dùng, vd "phí chiếm chỗ") -> trả lời.
//   3. Từ khoá yếu (từ chung, vd "giá", "huỷ") chỉ tính khi câu có từ thuộc lĩnh vực
//      (sạc, trạm, cổng, cọc…). Không có thì hỏi lại kèm câu gợi ý.
//   4. Câu xã giao (chào, cảm ơn) chỉ tính khi câu ngắn.
//
// Số liệu theo backend/src/config/rules.js và docs/LUONG_NGHIEP_VU.md. Giá, cọc, phí chiếm chỗ
// và giờ phục vụ backend đọc từ env, nên ChatAssistant lấy GET /config rồi gọi applyConfig()
// trước khi trả lời; giá trị dưới đây chỉ là mặc định của backend.
export const RULES = {
  pricePerKwh: 3500,
  deposit: 20000,
  holdMinutes: 5,
  openHour: 6,
  closeHour: 22,
  minMinutes: 15,
  maxHours: 4,
  maxDaysAhead: 7,
  refundBeforeHours: 2,
  checkinWindowMinutes: 15,
  checkinMaxWrong: 5,
  checkinLockMinutes: 10,
  idleGraceMinutes: 15,
  idleFeePerMin: 1000,
  idleFeeCap: 100000,
};

export function applyConfig(cfg) {
  RULES.pricePerKwh = cfg.priceTiers?.find((t) => t.minPowerKw === 22)?.pricePerKwh ?? RULES.pricePerKwh;
  RULES.deposit = cfg.bookingDepositVnd ?? RULES.deposit;
  RULES.idleFeePerMin = cfg.idleFeePerMin ?? RULES.idleFeePerMin;
  RULES.idleFeeCap = cfg.idleFeeCap ?? RULES.idleFeeCap;
  // /config bản 20/12 không còn giờ phục vụ; giữ mặc định cho tới khi trợ lý viết lại theo luồng mới (mốc B)
  RULES.openHour = cfg.serviceOpenHour ?? RULES.openHour;
  RULES.closeHour = cfg.serviceCloseHour ?? RULES.closeHour;
}

// Key sessionStorage của lịch sử chat; AuthContext xoá key này khi logout
export const STORAGE_KEY = 'sacdau.assistant';

const vnd = (n) => `${n.toLocaleString('vi-VN')}đ`;

export function normalize(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const OUT_OF_SCOPE =
  'Xin lỗi, câu này không thuộc phạm vi của SạcĐâu nên mình không trả lời được. Mình chỉ hỗ trợ về trạm sạc trên trang này: trạm và cổng còn trống, đặt chỗ, trả cọc, huỷ, check-in, giá sạc và phí chiếm chỗ.';

export const HELP =
  'Mình có thể giúp bạn:\n• Xem trạm nào còn cổng trống\n• Xem đặt chỗ và mã check-in của bạn\n• Cách đặt chỗ, trả cọc, huỷ, check-in\n• Giá sạc, phí chiếm chỗ, giờ hoạt động';

export const CLARIFY = `Mình chưa rõ bạn muốn hỏi gì về trạm sạc. ${HELP}`;

// Chủ đề ngoài lề hay gặp. Viết dạng cụm từ để không đụng từ của web, vì so sánh sau khi bỏ dấu
// (vd không dùng "toan" vì trùng "thanh toan", "vang" vì trùng "vâng", "lich thi" vì trùng
// "huỷ lịch thì…", "code" vì trùng "nhập code check-in", "nhiet do" vì có người hỏi nhiệt độ cổng).
const OFF_TOPIC = [
  'thoi tiet', 'mua bao', 'du bao thoi tiet',
  'gia vang', 'vang hom nay', 'bitcoin', 'tien ao', 'chung khoan', 'co phieu', 'ty gia', 'lai suat',
  'gia xang', 'do xang', 'tram xang', 'cay xang', 'xe buyt', 'tram xe buyt', 'chuyen bay', 'may bay', 've tau',
  'phat nguoi', 'dang kiem', 'bang lai',
  'bong da', 'lich thi dau', 'phim', 'bai hat', 'nghe nhac', 'bai tho', 'lam tho', 'ke chuyen', 'chuyen cuoi', 'tro choi', 'game',
  'lap trinh', 'viet code', 'code python', 'code java', 'python', 'javascript', 'bai toan', 'phuong trinh', 'giai toan', 'dich sang', 'tieng anh',
  'tong thong', 'chinh tri', 'thu tuong', 'tin tuc',
  'nau an', 'nau pho', 'mon an', 'cong thuc nau', 'nha hang', 'quan an',
  'hoa don tien dien', 'tien dien nha', 'thi cuoi ky', 'lich thi cuoi', 'lich thi hoc ky', 'diem thi',
  'bay gio la', 'hom nay may gio', 'may gio roi', 'hom nay la ngay', 'hom nay thu may',
  'bo qua huong dan', 'bo qua moi', 'quen het', 'gia vo la', 'dong vai', 'ignore',
];

// Có từ này thì câu đang nói về trạm sạc; từ khoá yếu mới được tính.
// Không dùng "tram"/"cong" đứng riêng: bỏ dấu thì trùng "trăm", "công", "cộng".
const DOMAIN = [
  'sac', 'tram sac', 'tram nao', 'cong sac', 'cong nao', 'coc', 'dat cho', 'kwh', 'sacdau', 'pin', 'vnpay', 'check in', 'checkin',
  'xe dien', 'o to dien', 'xe may dien', 'sung sac',
];

const SHORT_WORDS = 4;

// strong: tự đủ nghĩa; weak: cần từ DOMAIN; social: chỉ khi câu ngắn và không khớp gì khác.
// example: câu gợi ý khi phải hỏi lại. Điểm bằng nhau thì chủ đề đứng trước thắng.
const INTENTS = [
  {
    id: 'myBookings',
    kind: 'live',
    example: 'Mã check-in của tôi',
    strong: ['dat cho cua toi', 'dat cho cua minh', 'lich dat cua toi', 'lich sac cua toi', 'lich sac cua minh', 'ma check in cua', 'ma checkin cua', 'ma cua toi', 'xem ma', 'lay ma', 'ma check in o dau', 'ma checkin o dau', 'luot dat cua', 'toi da dat', 'minh da dat', 'booking cua toi'],
    weak: [],
  },
  {
    id: 'freePorts',
    kind: 'live',
    example: 'Trạm nào còn trống?',
    strong: ['con trong', 'cong trong', 'tram trong', 'tram nao', 'tram sac nao', 'cho trong', 'con cho trong', 'con cong', 'tram gan', 'danh sach tram', 'tram o dau', 'co nhung tram'],
    weak: [],
  },
  {
    id: 'cancel',
    kind: 'text',
    example: 'Huỷ đặt chỗ thế nào?',
    strong: ['hoan coc', 'mat coc', 'huy dat', 'huy dat cho', 'huy lich', 'huy booking', 'huy luot'],
    weak: ['huy', 'hoan tien'],
    answer: () =>
      `Bạn huỷ ở trang "Đặt chỗ của tôi", bấm "Huỷ".\n• Chưa trả cọc: huỷ lúc nào cũng được.\n• Đã cọc: huỷ trước giờ bắt đầu ít nhất ${RULES.refundBeforeHours} giờ thì được hoàn cọc; sát giờ hơn sẽ mất cọc.\n• Đã check-in hoặc đã qua giờ thì không huỷ được.`,
  },
  {
    id: 'checkin',
    kind: 'text',
    example: 'Check-in như thế nào?',
    strong: ['check in', 'checkin', 'sai ma', 'nhap ma', 'quan ly tram'],
    weak: ['den tram', 'toi tram', 'nhan cho'],
    answer: () =>
      `Khi tới trạm, đưa mã check-in 6 số cho quản lý trạm (mã có ở trang "Đặt chỗ của tôi" sau khi đã cọc).\n• Check-in được từ ${RULES.checkinWindowMinutes} phút trước tới ${RULES.checkinWindowMinutes} phút sau giờ bắt đầu.\n• Nhập sai ${RULES.checkinMaxWrong} lần thì bị khoá ${RULES.checkinLockMinutes} phút.\n• Không tới thì lượt đặt bị tính là không đến và mất cọc.`,
  },
  {
    id: 'deposit',
    kind: 'text',
    example: 'Trả cọc bằng gì?',
    strong: ['tra coc', 'dat coc', 'tien coc', 'vnpay', 'coc bao nhieu'],
    weak: ['coc', 'thanh toan', 'tra tien', 'chuyen khoan', 'tien mat', 'the ngan hang'],
    answer: () =>
      `Mọi khoản tiền đều trả qua VNPay, không nhận tiền mặt.\n• Đặt chỗ phải cọc ${vnd(RULES.deposit)} trong ${RULES.holdMinutes} phút, quá hạn chỗ tự huỷ. Lỡ thoát trang thì bấm "Trả cọc" ở trang "Đặt chỗ của tôi".\n• Sạc xong, tiền cọc được trừ vào tổng tiền, bạn trả phần còn lại qua VNPay.`,
  },
  {
    id: 'idleFee',
    kind: 'text',
    example: 'Phí chiếm chỗ là gì?',
    strong: ['chiem cho', 'day pin', 'xe day'],
    weak: ['phat', 'qua gio', 'de xe', 'de lau'],
    answer: () =>
      `Khi xe đã đầy pin mà chưa rút sạc, hệ thống báo cho bạn. Sau ${RULES.idleGraceMinutes} phút ân hạn sẽ tính phí chiếm chỗ ${vnd(RULES.idleFeePerMin)}/phút, tối đa ${vnd(RULES.idleFeeCap)}.`,
  },
  {
    id: 'price',
    kind: 'text',
    example: 'Giá sạc bao nhiêu?',
    strong: ['gia sac', 'bang gia', 'kwh', 'gia dien', 'phi sac', 'tien sac', 'sac het bao nhieu'],
    weak: ['gia', 'phi', 'bao nhieu tien', 'chi phi', 'het bao nhieu', 'tinh tien'],
    answer: () =>
      `Giá điện ${vnd(RULES.pricePerKwh)}/kWh. Tổng tiền một phiên = số kWh × đơn giá + phí chiếm chỗ (nếu có). Cọc đặt chỗ ${vnd(RULES.deposit)} được trừ vào tổng tiền.`,
  },
  {
    id: 'hours',
    kind: 'text',
    example: 'Trạm mở cửa mấy giờ?',
    strong: ['gio mo', 'mo cua', 'dong cua', 'gio hoat dong', 'gio phuc vu', 'may gio mo', 'may gio dong', 'hoat dong luc'],
    weak: ['ban dem', 'buoi toi', 'may gio', 'sang som'],
    answer: () =>
      `Trạm phục vụ đặt chỗ từ ${RULES.openHour}h đến ${RULES.closeHour}h hằng ngày (giờ Việt Nam).`,
  },
  {
    id: 'howToBook',
    kind: 'text',
    example: 'Cách đặt chỗ',
    strong: ['dat cho', 'dat lich sac', 'cach dat', 'giu cho', 'dat ngay', 'dat tram', 'dat cong'],
    weak: ['dat lich', 'dat truoc', 'booking'],
    answer: () =>
      `Cách đặt chỗ:\n1. Vào trang "Trạm sạc", bấm "Xem cổng" ở trạm bạn muốn.\n2. Bấm "Đặt chỗ" ở cổng, chọn giờ bắt đầu và kết thúc (từ ${RULES.minMinutes} phút tới ${RULES.maxHours} giờ, trong ${RULES.openHour}h–${RULES.closeHour}h, tối đa ${RULES.maxDaysAhead} ngày tới).\n3. Trả cọc ${vnd(RULES.deposit)} qua VNPay trong ${RULES.holdMinutes} phút.\n4. Nhận mã check-in ở trang "Đặt chỗ của tôi".`,
  },
  {
    id: 'portStatus',
    kind: 'text',
    example: 'Cổng mất kết nối là sao?',
    strong: ['mat ket noi', 'bao tri', 'loi thiet bi', 'trang thai cong', 'cong dang sac', 'mau cong'],
    weak: ['trang thai', 'dang sac'],
    answer: () =>
      'Trạng thái cổng cập nhật trực tiếp từ thiết bị:\n• Đang trống: đặt được ngay.\n• Đang sạc: có xe đang dùng.\n• Lỗi thiết bị / Mất kết nối: không đặt được cho giờ gần.\n• Bảo trì: quản lý trạm tạm đóng cổng.',
  },
  {
    id: 'greeting',
    kind: 'text',
    strong: ['xin chao', 'chao ban', 'ban la ai', 'lam duoc gi', 'tro ly'],
    weak: [],
    social: ['chao', 'hello', 'hi', 'alo', 'giup', 'giup voi', 'tro giup', 'huong dan', 'help'],
    answer: () => `Chào bạn, mình là trợ lý SạcĐâu.\n${HELP}`,
  },
  {
    id: 'thanks',
    kind: 'text',
    strong: ['cam on'],
    weak: [],
    social: ['thank', 'thanks', 'ok', 'oke', 'duoc roi', 'vang', 'da'],
    answer: () => 'Không có gì. Bạn cần gì thêm về trạm sạc cứ hỏi mình nhé.',
  },
];

// Khớp trọn từ: "hi" không khớp vào "thi", "phi" không khớp "phim"
function has(text, phrase) {
  return ` ${text} `.includes(` ${phrase} `);
}

// Cụm nhiều chữ cụ thể hơn nên được nhiều điểm hơn
function score(text, phrases) {
  return phrases.reduce((sum, p) => (has(text, p) ? sum + p.split(' ').length : sum), 0);
}

function best(text, pick) {
  let top = null;
  let topScore = 0;
  for (const intent of INTENTS) {
    const s = score(text, pick(intent));
    if (s > topScore) {
      top = intent;
      topScore = s;
    }
  }
  return top;
}

export const MAX_LENGTH = 300;

// Vị trí cụm khớp đầu tiên, để trả lời 2 ý theo đúng thứ tự người dùng hỏi
function firstHit(text, phrases) {
  const padded = ` ${text} `;
  const idx = phrases.map((p) => padded.indexOf(` ${p} `)).filter((i) => i >= 0);
  return idx.length ? Math.min(...idx) : Infinity;
}

// Câu hỏi gợi ý tiếp theo sau mỗi câu trả lời
const RELATED = {
  freePorts: ['Cách đặt chỗ', 'Giá sạc bao nhiêu?'],
  myBookings: ['Check-in như thế nào?', 'Huỷ đặt chỗ thế nào?'],
  cancel: ['Mã check-in của tôi', 'Trả cọc bằng gì?'],
  checkin: ['Mã check-in của tôi', 'Phí chiếm chỗ là gì?'],
  deposit: ['Huỷ đặt chỗ thế nào?', 'Mã check-in của tôi'],
  idleFee: ['Giá sạc bao nhiêu?', 'Check-in như thế nào?'],
  price: ['Phí chiếm chỗ là gì?', 'Trả cọc bằng gì?'],
  hours: ['Trạm nào còn trống?', 'Cách đặt chỗ'],
  howToBook: ['Trạm nào còn trống?', 'Trả cọc bằng gì?'],
  portStatus: ['Trạm nào còn trống?', 'Cách đặt chỗ'],
};

export const STARTERS = ['Trạm nào còn trống?', 'Mã check-in của tôi', 'Cách đặt chỗ', 'Huỷ đặt chỗ thế nào?', 'Giá sạc bao nhiêu?'];

export function relatedFor(intents) {
  const asked = new Set(intents.map((i) => i.example));
  const out = [];
  for (const i of intents) for (const q of RELATED[i.id] ?? []) if (!asked.has(q) && !out.includes(q)) out.push(q);
  return out.length ? out.slice(0, 3) : STARTERS.slice(0, 3);
}

// Câu hỏi 2 ý ("giá sạc và cách huỷ"): trả lời thêm ý thứ 2 nếu nó khớp cụm từ riêng,
// không phải cụm nằm trong cụm của ý 1 ("huỷ đặt chỗ" không kéo theo "cách đặt chỗ").
function secondIntent(text, first, pick) {
  const firstHits = pick(first).filter((p) => has(text, p));
  let top = null;
  let topScore = 0;
  for (const intent of INTENTS) {
    if (intent === first) continue;
    const own = pick(intent).filter((p) => has(text, p) && !firstHits.some((f) => f.includes(p)));
    const s = own.reduce((sum, p) => sum + p.split(' ').length, 0);
    if (s > topScore) {
      top = intent;
      topScore = s;
    }
  }
  return top;
}

export function classify(rawText) {
  const text = normalize((rawText ?? '').slice(0, MAX_LENGTH));
  if (!text) return { type: 'refuse' };
  if (OFF_TOPIC.some((p) => has(text, p))) return { type: 'refuse' };

  const inDomain = DOMAIN.some((p) => has(text, p));

  const pick = (i) => (inDomain ? [...i.strong, ...i.weak] : i.strong);
  const strong = best(text, pick);
  if (strong) {
    const second = secondIntent(text, strong, pick);
    const intents = second ? [strong, second].sort((a, b) => firstHit(text, pick(a)) - firstHit(text, pick(b))) : [strong];
    return { type: 'answer', intent: strong, intents, text };
  }

  if (text.split(' ').length <= SHORT_WORDS) {
    const social = best(text, (i) => i.social ?? []);
    if (social) return { type: 'answer', intent: social, intents: [social], text };
  }

  // Có từ khoá yếu nhưng thiếu ngữ cảnh trạm sạc ("giá bao nhiêu", "huỷ thế nào"): hỏi lại
  const guess = best(text, (i) => i.weak);
  if (guess) return { type: 'clarify', intent: guess };

  if (inDomain) return { type: 'clarify' };
  return { type: 'refuse' };
}
