const { z } = require('zod');
const pool = require('../../db');
const { query } = require('../../db');
const rules = require('../../config/rules');
const pricing = require('../pricing');
const { bandAt, listBands, nextBandChange } = require('../priceBands');
const { STATION_COLUMNS, withPorts } = require('../stations');
const { SESSION_SELECT, toChargingSession } = require('../chargingSessions');
const { BOOKING_SELECT, toBooking } = require('../bookings');
const { idleFeeAfter } = require('../sessionClose');
const { topupLimits } = require('../wallet');
const { normalize } = require('./text');

// Tool cho AI (docs/LUONG_NGHIEP_VU.md mục 13): chỉ đọc, không tool nào nhận userId.
// run(args, ctx) trả về dữ liệu gửi cho Gemini, nên KHÔNG được chứa dữ liệu riêng của tài xế;
// dữ liệu riêng chỉ đi qua ctx.cards, backend trả thẳng cho web.

const STATIONS_SHOWN = 8;
const BAND_NAMES = { offPeak: 'thấp điểm', normal: 'bình thường', peak: 'cao điểm' };

const vnTime = (date) =>
  date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

const nowBand = (now = new Date()) => {
  const next = nextBandChange(now);
  return { current: BAND_NAMES[bandAt(now)], next: BAND_NAMES[next.band], nextFrom: vnTime(next.at) };
};

const byBand = (prices) => ({ thapDiem: prices.offPeak, binhThuong: prices.normal, caoDiem: prices.peak });

// AI không được tự trừ hai giá, nên tính sẵn phần chênh
const bandGaps = ({ thapDiem, binhThuong, caoDiem }) => ({
  caoDiemHonThapDiem: caoDiem - thapDiem,
  caoDiemHonBinhThuong: caoDiem - binhThuong,
  binhThuongHonThapDiem: binhThuong - thapDiem,
});

const tierGaps = (tiers) => {
  const sorted = [...tiers].sort((a, b) => a.fromPowerKw - b.fromPowerKw);
  return sorted.flatMap((low, i) =>
    sorted.slice(i + 1).map((high) => ({
      fromPowerKw: low.fromPowerKw,
      toPowerKw: high.fromPowerKw,
      priceGap: Object.fromEntries(Object.entries(high.pricePerKwh).map(([band, price]) => [band, price - low.pricePerKwh[band]])),
    })),
  );
};

const portState = (port) => {
  if (port.serviceStatus === 'maintenance') return 'bảo trì';
  if (!port.online) return 'mất kết nối';
  if (port.status === 'fault') return 'lỗi thiết bị';
  if (port.status === 'finished') return 'chờ rút súng';
  if (port.status === 'charging') return 'đang sạc';
  if (port.reservedUntil) return 'đang giữ chỗ';
  return port.status === 'plugged' ? 'đã cắm súng' : 'trống';
};

const wordsOf = (text, ignored = []) => normalize(text).split(' ').filter((word) => word && !ignored.includes(word));
const hasAll = (words, wanted) => wanted.every((word) => words.includes(word));

// Thử từ chặt tới lỏng, dừng ở mức đầu tiên có kết quả. Bỏ "trụ", "cổng" ngay từ đầu thì "Cống Vị" chỉ còn "vị".
const findByName = (stations, name) => {
  const matchWith = (ignored) => {
    const wanted = wordsOf(name, ignored);
    return stations.filter((s) => hasAll(wordsOf([s.name, ...s.ports.map((p) => p.code)].join(' ')), wanted));
  };
  const matched = matchWith(['tram', 'sac']);
  if (matched.length > 0) return matched;
  const byCode = matchWith(['tram', 'sac', 'tru', 'cong']);
  if (byCode.length > 0) return byCode;
  // Tên khách gọi có chữ thừa ("Cầu Giấy, Hà Nội"): lấy trạm có đủ tên nằm trong đó
  return stations.filter((s) => {
    const own = wordsOf(s.name, ['tram', 'sac']);
    return own.length > 0 && hasAll(wordsOf(name), own);
  });
};

const findStations = async ({ name, onlyFree, minPowerKw, sortBy }) => {
  const { rows } = await query(`SELECT ${STATION_COLUMNS} FROM stations WHERE is_active ORDER BY id`);
  const all = await withPorts(rows);
  const stations = (name ? findByName(all, name) : all)
    .map((station) => ({
      name: station.name,
      ports: station.ports
        .map((p) => ({ code: p.code, powerKw: p.maxPowerKw, pricePerKwhNow: p.pricePerKwh, state: portState(p) }))
        .filter((p) => (!minPowerKw || p.powerKw >= minPowerKw) && (!onlyFree || p.state === 'trống')),
    }))
    .filter((station) => station.ports.length > 0)
    .map((station) => ({ ...station, freePorts: station.ports.filter((p) => p.state === 'trống').length }));

  const cheapest = (station) => Math.min(...station.ports.map((p) => p.pricePerKwhNow ?? Infinity));
  stations.sort((a, b) => (sortBy === 'price' ? cheapest(a) - cheapest(b) : b.freePorts - a.freePorts));
  const lowest = sortBy === 'price' && stations.length > 0 ? cheapest(stations[0]) : Infinity;
  return {
    asOf: vnTime(new Date()),
    totalStations: stations.length,
    // Nhiều trạm thường cùng một giá; không nói rõ thì AI lấy bậc rẻ nhất trong bảng giá dù chưa trạm nào có
    ...(Number.isFinite(lowest) && {
      cheapestNow: { pricePerKwhNow: lowest, stationsAtThisPrice: stations.filter((s) => cheapest(s) === lowest).length },
    }),
    stations: stations.slice(0, STATIONS_SHOWN),
  };
};

// Không phải tool: chat.js gửi kèm mọi câu hỏi để AI khỏi mất một vòng gọi chỉ để lấy giá
const getPricing = async () => {
  const tiers = (await pricing.listTiers(pool)).map((tier) => {
    const prices = byBand(tier.prices);
    return { fromPowerKw: tier.minPowerKw, pricePerKwh: prices, priceGap: bandGaps(prices) };
  });
  return {
    tiers,
    tierGaps: tierGaps(tiers),
    bands: listBands().map(({ band, from, to, days }) => ({ band: BAND_NAMES[band], from, to, daysOfWeek: days })),
    bandsNote: 'daysOfWeek: 0 là Chủ nhật. Giờ không nằm trong bands là khung bình thường',
    now: nowBand(),
    minBalance: rules.MIN_BALANCE_VND,
    defaultChargeAmount: rules.DEFAULT_AMOUNT_LIMIT_VND,
    minChargeAmount: rules.MIN_AMOUNT_LIMIT_VND,
    minTopup: rules.TOPUP_MIN_VND,
    maxTopupPerTime: rules.TOPUP_MAX_PER_TX_VND,
    maxWalletBalance: rules.WALLET_MAX_BALANCE_VND,
    idleGraceMinutes: rules.IDLE_GRACE_MINUTES,
    idleFeePerMinute: rules.IDLE_FEE_PER_MIN,
    idleFeeCapPerSession: rules.IDLE_FEE_CAP,
    holdMinutes: rules.HOLD_MINUTES,
  };
};

const estimateIdleFee = async ({ minutesAfterStop }) => {
  const { idleMinutes, idleFee } = idleFeeAfter(minutesAfterStop);
  return {
    minutesAfterStop,
    graceMinutes: rules.IDLE_GRACE_MINUTES,
    chargedMinutes: idleMinutes,
    idleFee,
    reachedCap: idleFee >= rules.IDLE_FEE_CAP,
    note: 'Chỉ tính khi sạc dừng vì đủ mức đã chọn, tài xế bấm Dừng hoặc pin đầy',
  };
};

// Tài xế chỉ nói "ví âm" thì AI hay tự điền 0 hoặc -1 rồi báo sai mức nạp, nên số dư phải có trong chữ tài xế gõ
const getMinTopup = async ({ balanceVnd }, { stated }) =>
  stated.includes(Math.abs(balanceVnd))
    ? { minTopup: topupLimits(balanceVnd).minTopup }
    : { error: 'Tài xế chưa nói số dư là bao nhiêu. Gọi show_account_card để họ xem ví, và nói lần nạp phải đủ để số dư lên mức tối thiểu.' };

const estimateCharge = async ({ energyKwh, amountVnd, powerKw }) => {
  const tiers = await pricing.listTiers(pool);
  const powers = powerKw ? [powerKw] : tiers.map((tier) => tier.minPowerKw || 7.4);
  const estimates = await Promise.all(
    powers.map(async (power) => {
      const prices = byBand(await pricing.pricesForPower(pool, power));
      const kwhFor = (price) => energyKwh ?? pricing.maxEnergyFor(amountVnd, price);
      const costs = energyKwh && Object.fromEntries(Object.entries(prices).map(([band, price]) => [band, Math.round(energyKwh * price)]));
      return {
        powerKw: power,
        ...(costs && { costGap: bandGaps(costs) }),
        byBand: Object.fromEntries(
          Object.entries(prices).map(([band, price]) => [
            band,
            {
              pricePerKwh: price,
              energyKwh: kwhFor(price),
              costVnd: costs ? costs[band] : amountVnd,
              minutes: Math.ceil((kwhFor(price) / power) * 60),
            },
          ]),
        ),
      };
    }),
  );
  return { note: 'Ước tính, xe có thể sạc chậm hơn công suất trụ', now: nowBand(), estimates };
};

const CARD_LOADERS = {
  wallet: async (userId) => {
    const { rows } = await query('SELECT wallet_balance FROM users WHERE id = $1', [userId]);
    return { type: 'wallet', balance: Number(rows[0].wallet_balance), minBalance: rules.MIN_BALANCE_VND };
  },
  session: async (userId) => {
    const { rows } = await query(`${SESSION_SELECT} WHERE cs.user_id = $1 ORDER BY cs.started_at DESC LIMIT 1`, [userId]);
    return { type: 'session', session: rows[0] ? toChargingSession(rows[0]) : null };
  },
  hold: async (userId) => {
    const { rows } = await query(
      `${BOOKING_SELECT} WHERE b.user_id = $1 AND b.status = 'confirmed' AND b.end_time > now() LIMIT 1`,
      [userId],
    );
    return { type: 'hold', hold: rows[0] ? toBooking(rows[0]) : null };
  },
};

const showAccountCard = async ({ kind }, { userId, cards }) => {
  if (!cards.some((card) => card.type === kind)) cards.push(await CARD_LOADERS[kind](userId));
  return { shown: true, note: 'Web đã hiện thẻ có số liệu thật ngay dưới câu trả lời. Bạn không được biết số liệu, đừng đoán.' };
};

const TOOLS = [
  {
    name: 'find_stations',
    description:
      'Tra trạm sạc đang hoạt động: cổng nào trống, công suất, giá mỗi kWh lúc này. Dùng khi hỏi trạm còn trống, trạm rẻ nhất, trạm theo tên hoặc mã, trụ công suất cao. Không biết khoảng cách tới tài xế.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên hoặc mã trạm/cổng, ví dụ "BN001". Bỏ trống để xem mọi trạm' },
        onlyFree: { type: 'boolean', description: 'true: chỉ lấy cổng đang trống' },
        minPowerKw: { type: 'number', description: 'Chỉ lấy cổng có công suất từ mức này, đơn vị kW' },
        sortBy: { type: 'string', enum: ['free', 'price'], description: 'free: nhiều cổng trống trước, price: rẻ trước' },
      },
    },
    schema: z.object({
      name: z.string().trim().max(100).optional(),
      onlyFree: z.boolean().optional(),
      minPowerKw: z.number().positive().max(360).optional(),
      sortBy: z.enum(['free', 'price']).optional(),
    }),
    run: findStations,
  },
  {
    name: 'estimate_idle_fee',
    description: 'Tính phí chiếm chỗ khi để xe lại sau khi sạc xong. Chỉ dùng khi tài xế nói số phút hoặc số giờ; hỏi mức phí chung thì lấy từ <bang_gia>.',
    parameters: {
      type: 'object',
      properties: {
        minutesAfterStop: { type: 'integer', description: 'Số phút từ lúc dừng sạc tới lúc rút súng, tính cả thời gian ân hạn. Phải là số tài xế nói, không tự nghĩ ra' },
      },
      required: ['minutesAfterStop'],
    },
    schema: z.object({ minutesAfterStop: z.number().int().min(0).max(10080) }),
    run: estimateIdleFee,
  },
  {
    name: 'get_min_topup',
    description:
      'Tính số tiền phải nạp ít nhất khi ví đang âm hoặc gần hết. Chỉ dùng khi tài xế tự nói số dư trong câu hỏi; không nói thì gọi show_account_card.',
    parameters: {
      type: 'object',
      properties: { balanceVnd: { type: 'integer', description: 'Số dư tài xế nói trong câu hỏi, đơn vị đồng. Ví âm thì là số âm. Không tự nghĩ ra' } },
      required: ['balanceVnd'],
    },
    schema: z.object({ balanceVnd: z.number().int().min(-1000000).max(rules.WALLET_MAX_BALANCE_VND) }),
    run: getMinTopup,
  },
  {
    name: 'estimate_charge',
    description:
      'Tính tiền và thời gian sạc ước tính. Truyền energyKwh để ra số tiền, hoặc amountVnd để ra số kWh. Biết dung lượng pin và phần trăm thì tự đổi ra kWh trước: pin 60 kWh từ 20% tới 80% là 36 kWh. Luôn dùng tool này thay vì tự nhân.',
    parameters: {
      type: 'object',
      properties: {
        energyKwh: { type: 'number', description: 'Số kWh cần sạc' },
        amountVnd: { type: 'integer', description: 'Số tiền muốn sạc, đơn vị đồng' },
        powerKw: { type: 'number', description: 'Công suất trụ, kW. Không biết thì bỏ trống để tính cho mọi bậc' },
      },
    },
    schema: z
      .object({
        energyKwh: z.number().positive().max(500).optional(),
        amountVnd: z.number().int().min(1000).max(10000000).optional(),
        powerKw: z.number().positive().max(360).optional(),
      })
      .refine((args) => (args.energyKwh === undefined) !== (args.amountVnd === undefined), {
        message: 'Cần đúng một trong hai: energyKwh hoặc amountVnd',
      }),
    run: estimateCharge,
  },
  {
    name: 'show_account_card',
    description:
      'Hiện thẻ dữ liệu của chính tài xế ngay dưới câu trả lời. wallet: số dư ví. session: phiên sạc mới nhất (số kWh, tiền). hold: lượt giữ trụ đang có. Dùng khi tài xế hỏi về tài khoản của họ.',
    parameters: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['wallet', 'session', 'hold'] } },
      required: ['kind'],
    },
    schema: z.object({ kind: z.enum(['wallet', 'session', 'hold']) }),
    run: showAccountCard,
  },
];

const DECLARATIONS = TOOLS.map(({ name, description, parameters }) => ({ type: 'function', name, description, parameters }));

// Tên tool lạ hoặc tham số sai thì trả lỗi cho AI tự sửa, không làm hỏng cả câu trả lời
const runTool = async (name, args, ctx) => {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { error: 'Không có tool này' };
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  return tool.run(parsed.data, ctx);
};

module.exports = { DECLARATIONS, getPricing, runTool };
