const { Router } = require('express');
const rules = require('../config/rules');

const router = Router();

// Public: giá và giờ phục vụ đọc từ env, frontend (trợ lý chat) lấy ở đây thay vì ghi cứng
router.get('/config', (_req, res) => {
  res.json({
    success: true,
    data: {
      unitPricePerKwh: rules.UNIT_PRICE_PER_KWH,
      bookingDepositVnd: rules.BOOKING_DEPOSIT_VND,
      idleFeePerMin: rules.IDLE_FEE_PER_MIN,
      idleFeeCap: rules.IDLE_FEE_CAP,
      serviceOpenHour: rules.SERVICE_OPEN_HOUR,
      serviceCloseHour: rules.SERVICE_CLOSE_HOUR,
    },
    error: null,
  });
});

module.exports = router;
