const { AppError } = require('../utils/http');

// Postgres không lưu được \u0000. Duyệt bằng ngăn xếp để body lồng sâu không làm tràn stack
const hasNullChar = (body) => {
  const stack = [body];
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === 'string' && value.includes('\u0000')) return true;
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) stack.push(child);
    }
  }
  return false;
};

const parseBody = (schema, body) => {
  if (hasNullChar(body)) throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu có ký tự không hợp lệ');
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    // Body không phải object (vd. một mảng) thì zod chỉ có câu tiếng Anh
    const wrongShape = issue?.code === 'invalid_type' && issue.path.length === 0;
    const message = (!wrongShape && issue?.message) || 'Dữ liệu không hợp lệ';
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
};

// Dùng cho route không cần xen logic (RBAC/IDOR) giữa lúc nhận request và lúc validate body
const validateBody = (schema) => (req, _res, next) => {
  try {
    req.body = parseBody(schema, req.body);
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = { parseBody, validateBody };
