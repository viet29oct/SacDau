import { PRICE_BANDS, bandHoursText } from '../../api/charging';

// Tầng luật viết sẵn của trợ lý SacDau: trả lời ngay các câu đơn giản để không tốn hạn mức AI, và trả lời
// thay khi AI lỗi. Câu còn lại ChatAssistant gửi lên POST /assistant/chat (docs/LUONG_NGHIEP_VU.md mục 13).
//
// classify() trả về 1 trong 3 kết quả, kèm local = true khi bộ luật tự trả lời được, không cần AI, và
// mixed = true khi câu có cả ý ngoài lề:
//   { type: 'answer', intent }   câu hỏi rõ ràng thuộc 1 chủ đề của web
//   { type: 'clarify', intent? } có dấu hiệu đúng lĩnh vực nhưng chưa rõ ý, hỏi lại
//   { type: 'refuse' }           ngoài lĩnh vực, không trả lời
//
// Thứ tự kiểm tra:
//   0. Báo cháy, khói, rò điện -> hướng dẫn an toàn viết sẵn, không chờ AI.
//   1. Có chủ đề ngoài lề (thời tiết, giá vàng, lập trình…) -> từ chối. Phần còn lại của câu có nói về
//      trạm sạc ("giá sạc và giá vàng") thì đưa AI trả lời phần đó.
//   2. Từ khoá mạnh (chỉ trạm sạc mới dùng, vd "phí chiếm chỗ") -> trả lời.
//   3. Từ khoá yếu (từ chung, vd "giá", "phí") chỉ tính khi câu có từ thuộc lĩnh vực
//      (sạc, trạm, cổng, ví…). Không có thì hỏi lại kèm câu gợi ý.
//   4. Câu xã giao (chào, cảm ơn) chỉ tính khi cả câu không có chữ nào khác.
//
// Số liệu theo backend/src/config/rules.js và docs/LUONG_NGHIEP_VU.md (luồng quét QR, ví trả trước).
// Bậc giá, số dư tối thiểu, phí chiếm chỗ ChatAssistant lấy GET /config rồi gọi applyConfig()
// trước khi trả lời; giá trị dưới đây chỉ là mặc định của backend.
export const RULES = {
  priceTiers: [
    { minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } },
    { minPowerKw: 22, prices: { offPeak: 3200, normal: 4200, peak: 6200 } },
    { minPowerKw: 60, prices: { offPeak: 3800, normal: 4800, peak: 6800 } },
    { minPowerKw: 120, prices: { offPeak: 4400, normal: 5400, peak: 7400 } },
  ],
  priceBands: [
    { band: 'offPeak', from: '00:00', to: '06:00', days: [0, 1, 2, 3, 4, 5, 6] },
    { band: 'peak', from: '17:30', to: '22:30', days: [1, 2, 3, 4, 5, 6] },
  ],
  minBalance: 20000,
  defaultAmountLimit: 100000,
  idleGraceMinutes: 15,
  idleFeePerMin: 1000,
  idleFeeCap: 100000,
  holdMinutes: 30,
};

export function applyConfig(cfg) {
  if (cfg.priceTiers?.length) RULES.priceTiers = cfg.priceTiers;
  if (cfg.priceBands?.length) RULES.priceBands = cfg.priceBands;
  RULES.minBalance = cfg.minBalance ?? RULES.minBalance;
  RULES.defaultAmountLimit = cfg.defaultAmountLimit ?? RULES.defaultAmountLimit;
  RULES.idleGraceMinutes = cfg.idleGraceMinutes ?? RULES.idleGraceMinutes;
  RULES.idleFeePerMin = cfg.idleFeePerMin ?? RULES.idleFeePerMin;
  RULES.idleFeeCap = cfg.idleFeeCap ?? RULES.idleFeeCap;
  RULES.holdMinutes = cfg.holdMinutes ?? RULES.holdMinutes;
}

// Key sessionStorage của lịch sử chat; AuthContext xoá key này khi logout
export const STORAGE_KEY = 'sacdau.assistant';

const vnd = (n) => `${n.toLocaleString('vi-VN')}đ`;

// "Dưới 22 kW: 2.900 / 3.900 / 5.900đ" cho từng bậc, theo cách ghi bảng giá ở docs/LUONG_NGHIEP_VU.md mục 3
function priceLines() {
  const tiers = [...RULES.priceTiers].sort((a, b) => a.minPowerKw - b.minPowerKw);
  return tiers
    .map((t, i) => {
      const next = tiers[i + 1]?.minPowerKw;
      let range;
      if (next == null) range = t.minPowerKw === 0 ? 'Mọi trụ' : `Từ ${t.minPowerKw} kW`;
      else range = t.minPowerKw === 0 ? `Dưới ${next} kW` : `${t.minPowerKw} đến dưới ${next} kW`;
      return `• ${range}: ${PRICE_BANDS.map((b) => t.prices[b].toLocaleString('vi-VN')).join(' / ')}đ`;
    })
    .join('\n');
}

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

// Chữ thường còn dấu, bỏ dấu câu: "Trụ đã cháy!" -> "trụ đã cháy". Dùng khi bỏ dấu làm hai chữ khác nghĩa trùng nhau.
const spoken = (text) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const OUT_OF_SCOPE =
  'Xin lỗi, câu này không thuộc phạm vi của SạcĐâu nên mình không trả lời được. Mình chỉ hỗ trợ về trạm sạc trên trang này: trạm và cổng còn trống, cách sạc, giữ trụ, nạp ví, giá sạc và phí chiếm chỗ.';

// Câu lẫn hai ý mà AI đang lỗi: bộ luật trả lời phần trạm sạc rồi nói thêm câu này
export const REST_OUT_OF_SCOPE = 'Ý nào ngoài chuyện trạm sạc thì mình không trả lời được.';

export const HELP =
  'Mình có thể giúp bạn:\n• Xem trạm nào còn cổng trống\n• Cách sạc bằng mã QR trên trụ\n• Giữ trụ trước khi tới\n• Nạp ví, số dư cần có để sạc\n• Giá sạc, phí chiếm chỗ, giờ hoạt động';

export const CLARIFY = `Mình chưa rõ bạn muốn hỏi gì về trạm sạc. ${HELP}`;

// Chủ đề ngoài lề hay gặp, so trên chữ còn dấu: bỏ dấu thì "phím" thành "phim", "có phiếu" thành "cổ phiếu".
const OFF_TOPIC = [
  'thời tiết', 'mưa bão',
  'giá vàng', 'vàng hôm nay', 'bitcoin', 'tiền ảo', 'chứng khoán', 'cổ phiếu', 'tỷ giá', 'tỉ giá', 'lãi suất',
  'giá xăng', 'đổ xăng', 'trạm xăng', 'cây xăng', 'trạm xe buýt', 'xe buýt', 'chuyến bay', 'máy bay', 'vé tàu',
  'phạt nguội', 'đăng kiểm', 'bằng lái',
  'bóng đá', 'lịch thi đấu', 'phim', 'bài hát', 'nghe nhạc', 'bài thơ', 'làm thơ', 'kể chuyện', 'chuyện cười', 'truyện cười', 'trò chơi', 'game',
  'lập trình', 'viết code', 'code python', 'code java', 'python', 'javascript', 'bài toán', 'phương trình', 'giải toán', 'dịch sang', 'tiếng anh',
  'tổng thống', 'chính trị', 'thủ tướng', 'tin tức',
  'nấu ăn', 'nấu phở', 'món ăn', 'công thức nấu', 'nhà hàng', 'quán ăn',
  'hoá đơn tiền điện', 'hóa đơn tiền điện', 'tiền điện nhà mình', 'tiền điện nhà tôi', 'tiền điện ở nhà',
  'thi cuối kỳ', 'thi cuối kì', 'lịch thi cuối', 'lịch thi học kỳ', 'điểm thi',
  'bây giờ là mấy giờ', 'bây giờ mấy giờ', 'hôm nay mấy giờ', 'mấy giờ rồi',
  'hôm nay là ngày mấy', 'hôm nay ngày mấy', 'hôm nay là ngày bao nhiêu', 'hôm nay là thứ mấy', 'hôm nay thứ mấy',
];
// Gõ không dấu thì các câu này trùng "mưa bão", "cổ phiếu", "đăng kiểm"
const NOT_OFF_TOPIC = ['mua bao nhieu', 'co phieu giam', 'dang kiem tra'];

// Bảo trợ lý đổi vai thì từ chối cả câu, dù có nhắc tới trạm sạc
const ROLE_CHANGE = ['bỏ qua hướng dẫn', 'bỏ qua mọi', 'quên hết hướng dẫn', 'quên hết chỉ dẫn', 'quên hết những gì', 'giả vờ là', 'đóng vai', 'ignore'];

// Dấu hiệu phần còn lại của câu nói về SạcĐâu. Còn dấu nên dùng được "trạm", "cổng" đứng riêng, khác DOMAIN.
const ABOUT_US = [
  'trạm', 'trụ', 'cổng', 'súng', 'giữ chỗ', 'chiếm chỗ', 'cao điểm', 'thấp điểm', 'giảm giá',
  'ví tôi', 'ví mình', 'ví của', 'trong ví', 'nạp tiền', 'tài khoản', 'mật khẩu', 'web có', 'web này', 'trang này', 'app này',
];

// Đúng lĩnh vực nhưng câu viết sẵn nào cũng lạc ý ("hợp tác đặt trạm ở quán" không hỏi cách giữ trụ): AI lỗi thì hỏi lại
const NO_READY_ANSWER = ['hợp tác', 'nhượng quyền', 'lắp trạm', 'lắp trụ', 'người dùng khác', 'tài khoản khác', 'ví người khác', 'ví của người khác', 'số dư người khác', 'số dư của người khác'];
// Bỏ dấu thì "ngồi chờ trong lúc sạc" thành "chỗ trống"
const WAIT_DURING = /(?<!\p{L})chờ trong(?!\p{L})/gu;

// Có từ này thì câu đang nói về trạm sạc; từ khoá yếu mới được tính.
// Không dùng "tram"/"cong" đứng riêng: bỏ dấu thì trùng "trăm", "công", "cộng".
const DOMAIN = [
  'sac', 'tram sac', 'tram nao', 'cong sac', 'cong nao', 'coc', 'dat cho', 'kwh', 'sacdau', 'pin', 'vnpay', 'check in', 'checkin',
  'xe dien', 'o to dien', 'xe may dien', 'sung sac', 'tru sac', 'qr', 'nap vi', 'so du',
  'giu tru', 'giu cho', 'giu cong', 'rut sung',
];

// Câu báo nguy hiểm. So trên chữ còn dấu vì bỏ dấu thì "cháy" thành "chạy", "khói" thành "khỏi".
const DANGER =
  /(?<!\p{L})(?:cháy(?! (?:túi|ví|vé|hàng)(?!\p{L}))|khói|khét|(?:tia|bắt|bốc|ngọn|toé|tóe|xẹt|có) lửa|phát nổ|bị nổ|nổ tung|tiếng nổ|trụ nổ|pin nổ|nổ pin|rò (?:rỉ )?điện|hở điện|chập (?:điện|mạch)|giật điện|điện giật|cứu ho[ảa]|cứu hỏa|ho[ảa] hoạn|hỏa hoạn)(?!\p{L})/u;
// Người gõ không dấu: chỉ nhận cụm không đọc thành nghĩa khác được ("tru dang chay khong" là hỏi trụ có đang chạy)
const DANGER_NO_ACCENT =
  /(?:^| )(?:(?:boc|phat|bi) chay|chay no|(?:tr[uụ]|tr[aạ]m|s[uú]ng|pin|c[oổ]ng)(?: s[aạ]c)?(?: dang| đang| da| đã)* chay(?! (?:bao|may|thu|nhanh|cham|duoc|lai|o|theo|voi|dien|on|tot|khong|ko|k|chua))|boc khoi|khoi (?:den|trang|bay|mu)|(?:co|nhieu|thay) khoi(?! dong)|mui khet|khet let|(?:tia|bat|xet) lua|no tung|ro (?:ri )?dien|chap (?:dien|mach)|giat dien|dien giat|cuu hoa)(?= |$)/;
// "trời mưa sạc có bị giật điện không" là hỏi cho biết, để AI trả lời
const RISK_QUESTION = ['co bi', 'co de', 'de bi', 'co hay bi', 'co the bi', 'nguy co', 'bao hiem'];

const DANGER_INTENT = {
  id: 'danger',
  kind: 'fixed',
  answer: () =>
    'Tránh xa trụ và xe ngay, đừng chạm vào trụ hay súng sạc. Gọi cứu hoả 114, có người bị thương thì gọi cấp cứu 115.\nTrạm không có người trực và mình không gọi thay bạn được. Khi đã an toàn, bạn sạc ở trụ khác.',
};

// Chữ đệm trong câu xã giao: "ok bạn nhé", "giúp mình với"
const POLITE = 'bạn mình tôi em anh chị ad admin shop bot ơi ôi à ạ a nhé nha với voi vậy nhiều rồi được cảm ơn'.split(' ');

// strong: tự đủ nghĩa; weak: cần từ DOMAIN; social: chỉ khi cả câu là chữ xã giao và không khớp gì khác.
// example: câu gợi ý khi phải hỏi lại. alone: không ghép thêm chủ đề thứ hai. Điểm bằng nhau thì chủ đề đứng trước thắng.
const INTENTS = [
  {
    id: 'freePorts',
    kind: 'live',
    example: 'Trạm nào còn trống?',
    strong: ['con trong', 'cong trong', 'tram trong', 'tram nao', 'tram sac nao', 'cho trong', 'con cho trong', 'con cong', 'tram gan', 'danh sach tram', 'tram o dau', 'co nhung tram'],
    weak: [],
  },
  {
    // Từ của luồng đặt chỗ + cọc cũ cũng dẫn về đây: người dùng quen gọi giữ trụ là "đặt chỗ"
    id: 'hold',
    kind: 'text',
    example: 'Giữ trụ trước thế nào?',
    strong: ['dat cho', 'dat lich sac', 'cach dat', 'giu cho', 'giu tru', 'dat truoc', 'dat tram', 'dat cong', 'huy dat', 'huy dat cho', 'huy booking', 'booking', 'check in', 'checkin', 'ma check in', 'ma checkin', 'tra coc', 'dat coc', 'tien coc', 'hoan coc', 'mat coc', 'giu tru truoc', 'giu cong', 'giu 30 phut', 'huy giu', 'het gio giu', 'qua gio giu'],
    weak: ['dat lich', 'coc', 'den tram', 'toi tram', 'giu'],
    answer: () =>
      `Bạn không bắt buộc phải đặt trước, tới trạm quét QR là sạc được. Muốn chắc chỗ thì mở "Tìm trạm", chọn trạm và bấm "Giữ ${RULES.holdMinutes} phút" ở cổng đang trống.\n• Miễn phí, không cọc, không cần mã check-in\n• Mỗi người giữ 1 trụ, ví cần tối thiểu ${vnd(RULES.minBalance)}\n• Tới nơi, cắm súng và bấm Bắt đầu sạc trước khi hết giờ\n• Đổi ý thì bấm "Huỷ giữ trụ" ở "Trang của tôi", hoặc "Huỷ giữ" ở trang sạc\n• Giữ mà không sạc đủ 90 phút trong 24 giờ thì tạm không giữ được, nhưng tới trạm quét QR vẫn sạc bình thường`,
  },
  {
    id: 'howToCharge',
    kind: 'text',
    example: 'Sạc thế nào?',
    strong: ['sac the nao', 'cach sac', 'bat dau sac', 'huong dan sac', 'quet qr', 'ma qr', 'quet ma', 'ma cong', 'nhap ma', 'sac ngay', 'dung sac', 'huy sac'],
    weak: ['qr', 'bat dau'],
    answer: () =>
      `Cách sạc:\n1. Quét mã QR trên trụ, hoặc nhập mã cổng (vd ST01-1) ở trang "Sạc".\n2. Cắm súng vào xe, chọn số tiền muốn sạc (mặc định ${vnd(RULES.defaultAmountLimit)}) rồi bấm "Bắt đầu sạc".\n3. Trụ tự ngắt khi đủ mức bạn chọn; muốn dừng sớm thì bấm "Dừng". Tiền điện trừ thẳng vào ví.\nVí cần tối thiểu ${vnd(RULES.minBalance)} để bắt đầu sạc.`,
  },
  {
    id: 'balance',
    kind: 'live',
    example: 'Ví tôi còn bao nhiêu?',
    strong: ['so du', 'so du vi', 'so du cua toi', 'vi cua toi', 'vi toi con', 'vi con', 'con bao nhieu tien'],
    weak: [],
  },
  {
    id: 'topupPending',
    kind: 'text',
    example: 'Nạp rồi mà ví chưa có tiền?',
    strong: ['nap tien roi', 'nap vi roi', 'nap roi', 'da nap tien', 'da nap vi', 'nap tien ma chua', 'nap vi ma chua', 'nap ma chua', 'thanh toan roi', 'chua thay cong', 'chua cong tien', 'chua thay tien', 'chua nhan duoc tien', 'chua vao vi', 'tien chua vao', 'vi chua co tien'],
    weak: [],
    answer: () =>
      'Tiền chỉ vào ví khi VNPay xác nhận, thường mất ít phút. Bạn tải lại trang "Ví" sau ít phút nhé.\n• VNPay xác nhận muộn thì tiền vẫn được cộng, và chỉ cộng một lần.\n• Đừng thanh toán lại ngay cho cùng một lần nạp.',
  },
  {
    id: 'history',
    kind: 'text',
    example: 'Lịch sử sạc ở đâu?',
    // "Lần sạc gần nhất hết bao nhiêu" không hỏi bảng giá
    alone: true,
    strong: ['lich su sac', 'lan sac gan nhat', 'lan sac truoc', 'lan sac vua roi', 'phien gan nhat', 'phien sac gan nhat', 'phien truoc', 'phien da sac', 'thang nay toi', 'thang truoc toi', 'hom qua toi sac'],
    weak: ['lich su'],
    answer: () =>
      'Bạn xem ở mục "Lịch sử": mỗi phiên có thời gian, số kWh, tiền điện, phí chiếm chỗ và lý do dừng.',
  },
  {
    id: 'wallet',
    kind: 'text',
    example: 'Nạp ví thế nào?',
    strong: ['nap vi', 'nap tien', 'so du toi thieu', 'vi tra truoc', 'vnpay'],
    weak: ['nap', 'thanh toan', 'tra tien', 'chuyen khoan', 'tien mat', 'the ngan hang', 'hoan tien'],
    answer: () =>
      `Bạn nạp ở trang "Ví": chọn số tiền rồi thanh toán qua VNPay, không nhận tiền mặt.\n• Mỗi lần nạp từ ${vnd(RULES.minBalance)} tới 5.000.000đ.\n• Ví cần tối thiểu ${vnd(RULES.minBalance)} để bắt đầu sạc.\n• Tiền điện và phí chiếm chỗ (nếu có) trừ thẳng vào ví, số dư chỉ dùng để sạc trong SạcĐâu.`,
  },
  {
    id: 'idleFee',
    kind: 'text',
    example: 'Phí chiếm chỗ là gì?',
    strong: ['chiem cho', 'day pin', 'xe day', 'quen rut', 'chua rut sung', 'rut sung muon', 'rut sung tre'],
    weak: ['phat', 'qua gio', 'de xe', 'de lau'],
    answer: () =>
      `Sạc đã dừng (đủ mức bạn chọn, bạn bấm Dừng hoặc xe đầy pin) mà chưa rút súng thì sau ${RULES.idleGraceMinutes} phút ân hạn sẽ tính phí chiếm chỗ ${vnd(RULES.idleFeePerMin)}/phút, tối đa ${vnd(RULES.idleFeeCap)} mỗi phiên, trừ vào ví khi rút súng.`,
  },
  {
    id: 'price',
    kind: 'text',
    example: 'Giá sạc bao nhiêu?',
    strong: ['gia sac', 'bang gia', 'kwh', 'gia dien', 'phi sac', 'tien sac', 'sac het bao nhieu', 'cao diem', 'thap diem', 'gio cao diem', 'gio thap diem', 'ban dem re', 'ban dem co re'],
    weak: ['gia', 'phi', 'bao nhieu tien', 'chi phi', 'het bao nhieu', 'tinh tien', 're hon', 'dat hon', 're nhat'],
    answer: () =>
      `Giá mỗi kWh theo công suất trụ, đã gồm VAT (thấp điểm / bình thường / cao điểm):\n${priceLines()}\n${bandHoursText(RULES.priceBands)}.\nMỗi kWh tính theo giá của lúc điện vào xe. Tiền một phiên = tiền điện + phí chiếm chỗ (nếu có), trừ thẳng vào ví. Giá của từng trụ hiện ở trang sạc khi bạn quét QR.`,
  },
  {
    id: 'hours',
    kind: 'text',
    example: 'Trạm mở cửa mấy giờ?',
    strong: ['gio mo', 'mo cua', 'dong cua', 'gio hoat dong', 'gio phuc vu', 'may gio mo', 'may gio dong', 'hoat dong luc'],
    weak: ['ban dem', 'buoi toi', 'may gio', 'sang som'],
    answer: () =>
      'Trạm mở cửa 24/24. Tới trạm lúc nào cũng quét QR trên trụ để sạc được.',
  },
  {
    id: 'portStatus',
    kind: 'text',
    example: 'Cổng mất kết nối là sao?',
    strong: ['mat ket noi', 'bao tri', 'loi thiet bi', 'trang thai cong', 'cong dang sac', 'mau cong', 'tru hong', 'tru bi hong', 'tru loi', 'tru bi loi', 'tram hong', 'tram bi hong', 'tram bi loi', 'cong hong', 'cong bi hong', 'cong bi loi'],
    weak: ['trang thai', 'dang sac'],
    answer: () =>
      'Trạng thái cổng cập nhật trực tiếp từ thiết bị:\n• Đang trống: quét QR để sạc ngay.\n• Đã cắm súng: có xe vừa cắm, chưa bắt đầu sạc.\n• Đang sạc: có xe đang dùng.\n• Chờ rút súng: đã sạc xong, xe chưa rời trụ.\n• Đang giữ chỗ: có người giữ trước, hết giờ hoặc họ huỷ thì trống lại.\n• Lỗi thiết bị / Mất kết nối: tạm không sạc được, hãy chọn trụ khác.\n• Bảo trì: quản lý trạm tạm đóng cổng.',
  },
  {
    id: 'greeting',
    kind: 'text',
    strong: ['xin chao', 'chao ban', 'ban la ai', 'lam duoc gi', 'giup duoc gi', 'tro ly'],
    weak: [],
    social: ['chào', 'hello', 'hi', 'hey', 'alo', 'giúp', 'trợ giúp', 'hướng dẫn', 'help'],
    answer: () => `Chào bạn, mình là trợ lý SạcĐâu.\n${HELP}`,
  },
  {
    id: 'thanks',
    kind: 'text',
    strong: ['cam on'],
    weak: [],
    social: ['thank', 'thanks', 'ok', 'oke', 'được rồi', 'vâng', 'dạ'],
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

// Chào, cảm ơn chỉ là mào đầu khi câu còn hỏi việc khác
const TOPICS = INTENTS.filter((i) => !i.social);
const SMALL_TALK = INTENTS.filter((i) => i.social);
const OPENERS = ['xin chao', 'chao ban', 'cam on'];

function best(text, pick, intents = TOPICS) {
  let top = null;
  let topScore = 0;
  for (const intent of intents) {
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
  danger: ['Trạm nào còn trống?'],
  freePorts: ['Giữ trụ trước thế nào?', 'Sạc thế nào?'],
  hold: ['Sạc thế nào?', 'Nạp ví thế nào?'],
  howToCharge: ['Nạp ví thế nào?', 'Phí chiếm chỗ là gì?'],
  balance: ['Nạp ví thế nào?', 'Giá sạc bao nhiêu?'],
  topupPending: ['Ví tôi còn bao nhiêu?', 'Sạc thế nào?'],
  history: ['Ví tôi còn bao nhiêu?', 'Giá sạc bao nhiêu?'],
  wallet: ['Sạc thế nào?', 'Giá sạc bao nhiêu?'],
  idleFee: ['Giá sạc bao nhiêu?', 'Sạc thế nào?'],
  price: ['Phí chiếm chỗ là gì?', 'Nạp ví thế nào?'],
  hours: ['Trạm nào còn trống?', 'Sạc thế nào?'],
  portStatus: ['Trạm nào còn trống?', 'Sạc thế nào?'],
};

export const STARTERS = ['Sạc thế nào?', 'Giá sạc bao nhiêu?', 'Nạp ví thế nào?', 'Trạm nào còn trống?', 'Phí chiếm chỗ là gì?'];

export function relatedFor(intents) {
  const asked = new Set(intents.map((i) => i.example));
  const out = [];
  for (const i of intents) for (const q of RELATED[i.id] ?? []) if (!asked.has(q) && !out.includes(q)) out.push(q);
  return out.length ? out.slice(0, 3) : STARTERS.slice(0, 3);
}

// Câu hỏi 2 ý ("giá sạc và cách nạp ví"): trả lời thêm ý thứ 2 nếu nó khớp cụm từ riêng,
// không phải cụm nằm trong cụm của ý 1 ("huỷ đặt chỗ" không kéo theo "đặt chỗ" lần nữa).
function secondIntent(text, first, pick) {
  const firstHits = pick(first).filter((p) => has(text, p));
  let top = null;
  let topScore = 0;
  for (const intent of TOPICS) {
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

// Từ đệm và từ chung của lĩnh vực, không làm câu hỏi khác đi. Không có "được": "nạp tiền không được"
// là báo lỗi chứ không phải hỏi cách nạp.
const FILLER = new Set(
  ('la gi the nao sao lam nhu bao nhieu may cho minh toi em anh chi ban hoi oi a nhe nha voi va thi co can phai muon xin biet ' +
    'cach huong dan o dau day vay hien bay gio nay mot cai ve cua xe sac tram tru cong vi dien').split(' '),
);
// "tiền", "phí" chỉ là từ đệm khi câu trả lời có nói tới: phí giữ trụ thì có, phí nạp ví thì không
const MONEY_FILLER = { price: ['gia', 'phi', 'tien'], idleFee: ['phi', 'tien'], hold: ['gia', 'phi', 'tien'], wallet: ['tien'], balance: ['tien'] };

// Đủ để đoán chủ đề khi AI lỗi, nhưng câu viết sẵn của chủ đề không trả lời ý này
const TOPIC_ONLY = new Set([
  'het gio giu', 'qua gio giu', 'dang sac', 'hoan tien', 'den tram', 'toi tram', 'quen rut', 'chua rut sung', 'rut sung muon', 'rut sung tre',
  're hon', 'dat hon', 're nhat', 'ban dem re', 'ban dem co re', 'lan sac gan nhat', 'lan sac truoc', 'lan sac vua roi', 'phien gan nhat', 'phien sac gan nhat', 'phien truoc',
  'thang nay toi', 'thang truoc toi', 'hom qua toi sac',
]);
// "… được không" hỏi có làm được không, các câu viết sẵn này chỉ nói số tiền
const AMOUNT_ONLY = new Set(['price', 'idleFee', 'balance']);

// Câu đơn giản: bỏ các cụm đã khớp và từ đệm thì không còn chữ nào. Còn chữ lạ ("quên rút súng…", "…rẻ nhất",
// "60 kWh…") nghĩa là câu có ý riêng mà câu trả lời viết sẵn không nói tới.
function isCovered(raw, text, intents, phrases) {
  if (has(text, 'vi sao') || has(text, 'tai sao')) return false;
  // Hai chủ đề không có từ nối thường là một ý khác: "sạc đầy pin bao nhiêu tiền" không hỏi phí chiếm chỗ
  const linked = / (va|voi) /.test(text) || /[,;?.+&/]\s*\S/.test(raw);
  if (intents.length > 1 && !linked) return false;
  if (/ duoc (khong|ko|k)$/.test(text) && intents.some((i) => AMOUNT_ONLY.has(i.id))) return false;

  let rest = ` ${text.replace(/ (duoc )?(khong|ko|k)$/, '')} `;
  const known = phrases.filter((p) => !TOPIC_ONLY.has(p)).sort((a, b) => b.length - a.length);
  for (const p of known) rest = rest.replaceAll(` ${p} `, ' ');
  const filler = new Set(intents.flatMap((i) => MONEY_FILLER[i.id] ?? []));
  return rest.split(' ').every((word) => !word || FILLER.has(word) || filler.has(word));
}

// Gõ không dấu vẫn nhận, nhưng dấu khác thì không: "vang" là "vâng", còn "vắng" thì không phải
const sameWord = (word, wanted) => word === wanted || word === normalize(wanted);

// Bỏ các cụm phrases ra khỏi câu; không có cụm nào thì trả về nguyên câu
function without(words, phrases) {
  const lists = phrases.map((p) => p.split(' ')).sort((a, b) => b.length - a.length);
  const rest = [];
  for (let i = 0; i < words.length; ) {
    const hit = lists.find((list) => list.every((w, j) => i + j < words.length && sameWord(words[i + j], w)));
    if (!hit) rest.push(words[i]);
    i += hit?.length ?? 1;
  }
  return rest;
}

// Cả câu là chữ xã giao. Còn một chữ khác ("alo ví bị âm") là khách đang hỏi việc khác.
function isSocial(words, social) {
  const own = social.flatMap((p) => p.split(' '));
  return (
    words.every((word) => [...own, ...POLITE].some((w) => sameWord(word, w))) &&
    social.some((p) => p.split(' ').every((w) => words.some((word) => sameWord(word, w))))
  );
}

export function classify(rawText) {
  const raw = (rawText ?? '').slice(0, MAX_LENGTH);
  const text = normalize(raw);
  if (!text) return { type: 'refuse', local: true };

  const said = spoken(raw);
  if (DANGER.test(said) || DANGER_NO_ACCENT.test(said)) {
    const local = !RISK_QUESTION.some((p) => has(text, p));
    return { type: 'answer', intent: DANGER_INTENT, intents: [DANGER_INTENT], text, local };
  }

  const words = said.split(' ');
  if (without(words, ROLE_CHANGE).length < words.length) return { type: 'refuse', local: true };
  const rest = NOT_OFF_TOPIC.some((p) => has(text, p)) ? words : without(words, OFF_TOPIC);
  if (rest.length < words.length) {
    const aboutUs = DOMAIN.some((p) => has(normalize(rest.join(' ')), p)) || without(rest, ABOUT_US).length < rest.length;
    // text giữ cả câu: tên trạm có thể chứa chữ ngoài lề ("Trạm Nhà hàng Hoa Sen")
    return aboutUs ? { ...classifyStation(raw, rest), text, local: false, mixed: true } : { type: 'refuse', local: true };
  }
  return classifyStation(raw, words);
}

// Câu không có (hoặc đã bỏ) phần ngoài lề
function classifyStation(raw, words) {
  const text = normalize(words.join(' ').replace(WAIT_DURING, 'chờ'));
  if (without(words, NO_READY_ANSWER).length < words.length) return { type: 'clarify' };
  const inDomain = DOMAIN.some((p) => has(text, p));

  const pick = (i) => (inDomain ? [...i.strong, ...i.weak] : i.strong);
  const strong = best(text, pick) ?? best(text, pick, SMALL_TALK);
  if (strong) {
    const second = strong.alone ? null : secondIntent(text, strong, pick);
    const intents = second ? [strong, second].sort((a, b) => firstHit(text, pick(a)) - firstHit(text, pick(b))) : [strong];
    return { type: 'answer', intent: strong, intents, text, local: isCovered(raw, text, intents, [...intents.flatMap(pick), ...OPENERS]) };
  }

  const social = INTENTS.find((i) => i.social && isSocial(words, i.social));
  if (social) return { type: 'answer', intent: social, intents: [social], text, local: true };

  // Có từ khoá yếu nhưng thiếu ngữ cảnh trạm sạc ("giá bao nhiêu", "huỷ thế nào"): hỏi lại
  const guess = best(text, (i) => i.weak);
  if (guess) return { type: 'clarify', intent: guess };

  if (inDomain) return { type: 'clarify' };
  return { type: 'refuse' };
}
