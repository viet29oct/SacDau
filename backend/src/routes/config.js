const { Router } = require('express');
const pool = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { asyncHandler, ok } = require('../utils/http');
const { logAudit } = require('../services/audit');
const rules = require('../config/rules');
const pricing = require('../services/pricing');
const { listBands } = require('../services/priceBands');

const router = Router();

// Public: bảng giá và các mức tiền đang dùng, frontend (trang sạc, trợ lý chat) lấy ở đây thay vì ghi cứng
router.get(
  '/config',
  asyncHandler(async (_req, res) => {
    ok(res, {
      priceTiers: await pricing.listTiers(pool),
      priceBands: listBands(),
      minBalance: rules.MIN_BALANCE_VND,
      defaultAmountLimit: rules.DEFAULT_AMOUNT_LIMIT_VND,
      idleGraceMinutes: rules.IDLE_GRACE_MINUTES,
      idleFeePerMin: rules.IDLE_FEE_PER_MIN,
      idleFeeCap: rules.IDLE_FEE_CAP,
      holdMinutes: rules.HOLD_MINUTES,
    });
  }),
);

// GET /price-tiers — public, bậc giá theo công suất cổng
router.get(
  '/price-tiers',
  asyncHandler(async (_req, res) => {
    ok(res, await pricing.listTiers(pool));
  }),
);

// PUT /price-tiers (chỉ admin) — thay cả bảng. Phiên đang chạy giữ giá đã chụp lúc bắt đầu.
router.put(
  '/price-tiers',
  authMiddleware,
  rbacMiddleware('admin'),
  asyncHandler(async (req, res) => {
    const tiers = await withTransaction(async (client) => {
      const saved = await pricing.replaceTiers(client, req.body);
      await pricing.assertNoLoss(client);
      return saved;
    });
    await logAudit(req.user.id, 'price_tiers.replace', { tiers });
    ok(res, tiers);
  }),
);

module.exports = router;
