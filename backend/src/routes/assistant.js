const { Router } = require('express');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { assistantMinuteLimiter, assistantDayLimiter } = require('../middleware/rateLimiter');
const { asyncHandler, ok } = require('../utils/http');
const { parseBody } = require('../validation/validate');
const { assistantChatSchema } = require('../validation/schemas');
const { answerQuestion } = require('../services/assistant/chat');

const router = Router();

// POST /assistant/chat { message, history? } — câu hỏi mà bộ luật ở frontend không trả lời được
// (docs/LUONG_NGHIEP_VU.md mục 13)
router.post(
  '/assistant/chat',
  authMiddleware,
  rbacMiddleware('driver'),
  assistantMinuteLimiter,
  assistantDayLimiter,
  asyncHandler(async (req, res) => {
    const { message, history } = parseBody(assistantChatSchema, req.body);
    ok(res, await answerQuestion({ userId: req.user.id, message, history }));
  }),
);

module.exports = router;
