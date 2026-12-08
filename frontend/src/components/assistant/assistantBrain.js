// Trợ lý SacDau: chỉ trả lời trong phạm vi trạm sạc của web, không gọi AI bên ngoài.
// Câu hỏi được bỏ dấu, so với từ khoá của từng chủ đề; không khớp chủ đề nào thì từ chối.
//
// Số liệu lấy theo mặc định ở backend/src/config/rules.js và docs/LUONG_NGHIEP_VU.md.
// Backend đổi biến môi trường (giá, cọc…) thì sửa lại RULES ở đây.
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
  'Xin lỗi, mình chỉ là trợ lý của SacDau nên chỉ trả lời câu hỏi về trạm sạc trên trang này: trạm và cổng còn trống, đặt chỗ, trả cọc, huỷ, check-in, giá sạc và phí chiếm chỗ.';

const HELP =
  'Mình có thể giúp bạn:\n• Xem trạm nào còn cổng trống\n• Xem đặt chỗ và mã check-in của bạn\n• Cách đặt chỗ, trả cọc, huỷ, check-in\n• Giá sạc, phí chiếm chỗ, giờ hoạt động';

// kind 'text': trả lời cố định; kind 'live': cần gọi API (ChatAssistant xử lý)
// Thứ tự quan trọng khi điểm bằng nhau: chủ đề đứng trước thắng.
const INTENTS = [
  {
    id: 'myBookings',
    kind: 'live',
    keywords: ['cua toi', 'cua minh', 'ma check', 'ma checkin', 'lich cua', 'toi da dat', 'minh da dat', 'booking cua'],
  },
  {
    id: 'freePorts',
    kind: 'live',
    keywords: ['con trong', 'cong trong', 'tram trong', 'tram nao', 'cho trong', 'con cho', 'con cong', 'dang trong', 'tram gan', 'danh sach tram'],
  },
  {
    id: 'cancel',
    kind: 'text',
    keywords: ['huy', 'hoan coc', 'hoan tien', 'mat coc'],
    answer: () =>
      `Bạn huỷ ở trang "Đặt chỗ của tôi", bấm "Huỷ".\n• Chưa trả cọc: huỷ lúc nào cũng được.\n• Đã cọc: huỷ trước giờ bắt đầu ít nhất ${RULES.refundBeforeHours} giờ thì được hoàn cọc; sát giờ hơn sẽ mất cọc.\n• Đã check-in hoặc đã qua giờ thì không huỷ được.`,
  },
  {
    id: 'checkin',
    kind: 'text',
    keywords: ['check in', 'checkin', 'nhan cho', 'toi tram', 'den tram', 'quan ly tram', 'sai ma'],
    answer: () =>
      `Khi tới trạm, đưa mã check-in 6 số cho quản lý trạm (mã có ở trang "Đặt chỗ của tôi" sau khi đã cọc).\n• Check-in được từ ${RULES.checkinWindowMinutes} phút trước tới ${RULES.checkinWindowMinutes} phút sau giờ bắt đầu.\n• Nhập sai ${RULES.checkinMaxWrong} lần thì bị khoá ${RULES.checkinLockMinutes} phút.\n• Không tới thì lượt đặt bị tính là không đến và mất cọc.`,
  },
  {
    id: 'deposit',
    kind: 'text',
    keywords: ['coc', 'tra coc', 'vnpay', 'thanh toan', 'tra tien', 'chuyen khoan', 'tien mat', 'the ngan hang'],
    answer: () =>
      `Mọi khoản tiền đều trả qua VNPay, không nhận tiền mặt.\n• Đặt chỗ phải cọc ${vnd(RULES.deposit)} trong ${RULES.holdMinutes} phút, quá hạn chỗ tự huỷ. Lỡ thoát trang thì bấm "Trả cọc" ở trang "Đặt chỗ của tôi".\n• Sạc xong, tiền cọc được trừ vào tổng tiền, bạn trả phần còn lại qua VNPay.`,
  },
  {
    id: 'idleFee',
    kind: 'text',
    keywords: ['chiem cho', 'day pin', 'xe day', 'phat', 'qua gio', 'de xe'],
    answer: () =>
      `Khi xe đã đầy pin mà chưa rút súng, hệ thống báo cho bạn. Sau ${RULES.idleGraceMinutes} phút ân hạn sẽ tính phí chiếm chỗ ${vnd(RULES.idleFeePerMin)}/phút, tối đa ${vnd(RULES.idleFeeCap)}.`,
  },
  {
    id: 'price',
    kind: 'text',
    keywords: ['gia', 'bao nhieu tien', 'chi phi', 'kwh', 'tinh tien', 'het bao nhieu', 'bang gia', 'phi'],
    answer: () =>
      `Giá điện ${vnd(RULES.pricePerKwh)}/kWh. Tổng tiền một phiên = số kWh × đơn giá + phí chiếm chỗ (nếu có). Cọc đặt chỗ ${vnd(RULES.deposit)} được trừ vào tổng tiền.`,
  },
  {
    id: 'hours',
    kind: 'text',
    keywords: ['gio mo', 'mo cua', 'dong cua', 'may gio', 'gio hoat dong', 'gio phuc vu', 'ban dem', 'buoi toi'],
    answer: () =>
      `Trạm phục vụ đặt chỗ từ ${RULES.openHour}h đến ${RULES.closeHour}h hằng ngày (giờ Việt Nam).`,
  },
  {
    id: 'howToBook',
    kind: 'text',
    keywords: ['dat cho', 'dat lich', 'dat truoc', 'booking', 'cach dat', 'giu cho', 'dat ngay'],
    answer: () =>
      `Cách đặt chỗ:\n1. Vào trang "Trạm sạc", bấm "Xem cổng" ở trạm bạn muốn.\n2. Bấm "Đặt chỗ" ở cổng, chọn giờ bắt đầu và kết thúc (từ ${RULES.minMinutes} phút tới ${RULES.maxHours} giờ, trong ${RULES.openHour}h–${RULES.closeHour}h, tối đa ${RULES.maxDaysAhead} ngày tới).\n3. Trả cọc ${vnd(RULES.deposit)} qua VNPay trong ${RULES.holdMinutes} phút.\n4. Nhận mã check-in ở trang "Đặt chỗ của tôi".`,
  },
  {
    id: 'portStatus',
    kind: 'text',
    keywords: ['trang thai', 'mat ket noi', 'bao tri', 'loi thiet bi', 'dang sac', 'mau'],
    answer: () =>
      'Trạng thái cổng cập nhật trực tiếp từ thiết bị:\n• Đang trống: đặt được ngay.\n• Đang sạc: có xe đang dùng.\n• Lỗi thiết bị / Mất kết nối: không đặt được cho giờ gần.\n• Bảo trì: quản lý trạm tạm đóng cổng.',
  },
  {
    id: 'greeting',
    kind: 'text',
    keywords: ['xin chao', 'chao', 'hello', 'hi', 'alo', 'giup', 'tro giup', 'ban la ai', 'lam duoc gi', 'huong dan'],
    answer: () => `Chào bạn, mình là trợ lý SacDau.\n${HELP}`,
  },
  {
    id: 'thanks',
    kind: 'text',
    keywords: ['cam on', 'thank', 'ok', 'duoc roi'],
    answer: () => 'Không có gì. Bạn cần gì thêm về trạm sạc cứ hỏi mình nhé.',
  },
];

// Từ khoá phải khớp trọn từ: "hi" không được khớp vào "thi", "phi" không khớp "phim"
function matches(text, keyword) {
  return ` ${text} `.includes(` ${keyword} `);
}

// Từ khoá 1 chữ dễ trùng câu ngoài lề ("giá vàng", "huỷ chuyến bay", "phạt nguội").
// Chỉ khớp bằng những từ này thì câu phải ngắn hoặc có từ thuộc lĩnh vực trạm sạc.
const WEAK = new Set(['gia', 'phi', 'huy', 'phat', 'mau', 'ok', 'chao', 'hi', 'hello', 'alo', 'giup', 'booking', 'coc', 'kwh']);
const DOMAIN = ['sac', 'tram', 'cong', 'dien', 'coc', 'dat cho', 'kwh', 'sacdau', 'pin', 'vnpay', 'check in', 'checkin', 'sung'];
const SHORT_WORDS = 3;

export function classify(rawText) {
  const text = normalize(rawText);
  if (!text) return null;
  const inDomain = DOMAIN.some((d) => matches(text, d));
  const short = text.split(' ').length <= SHORT_WORDS;
  let best = null;
  let bestScore = 0;
  for (const intent of INTENTS) {
    let score = 0;
    for (const k of intent.keywords) {
      if (!matches(text, k)) continue;
      if (WEAK.has(k) && !inDomain && !short) continue;
      // Từ khoá dài (nhiều chữ) cụ thể hơn nên được cộng nhiều điểm hơn
      score += k.split(' ').length;
    }
    if (score > bestScore) {
      best = intent;
      bestScore = score;
    }
  }
  return best;
}

export { HELP };
