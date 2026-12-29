const { z } = require('zod');
const rules = require('../config/rules');
const { MAX_ID } = require('../utils/ids');
const { parseEmail, parseName, parsePassword } = require('../services/users');

// Bọc lại các hàm validate tay đã có (giữ đúng quy tắc cũ: trim/lowercase email,
// giới hạn 72 byte cho bcrypt...) thành field zod, để không viết trùng 2 lần logic.
const wrapParser = (parse) =>
  z.any().transform((value, ctx) => {
    try {
      return parse(value);
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: err.message });
      return z.NEVER;
    }
  });

const nameField = wrapParser(parseName);
const emailField = wrapParser(parseEmail);
const passwordField = wrapParser(parsePassword);

// Tự đăng ký luôn là tài xế (2026-11-18): quản lý trạm là nhân viên, do admin tạo qua POST /users.
// Giữ field role tuỳ chọn để frontend cũ gửi role='driver' vẫn chạy.
const registerSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
  role: z
    .literal('driver', { error: () => 'Chỉ đăng ký được tài khoản tài xế; tài khoản quản lý trạm do admin cấp' })
    .optional(),
});

const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
  role: z.enum(['driver', 'owner'], { error: () => 'role phải là driver hoặc owner' }),
});

const userStatusSchema = z.object({
  isActive: z.boolean({ error: () => 'isActive phải là true/false' }),
});

// Login không siết định dạng email ở đây -> sai email/sai password phải trả cùng 1 lỗi 401
// (xem routes/auth.js), không được lộ qua lỗi 400 khác nhau.
const loginSchema = z.object({
  email: z.string({ error: () => 'Cần email và password' }),
  password: z.string({ error: () => 'Cần email và password' }),
});

const updateUserSchema = z
  .object({
    name: nameField.optional(),
    email: emailField.optional(),
  })
  .refine((data) => data.name !== undefined || data.email !== undefined, {
    message: 'Cần ít nhất name hoặc email',
  });

const changePasswordSchema = z.object({
  currentPassword: z.string({ error: () => 'Hãy nhập mật khẩu hiện tại' }).min(1, 'Hãy nhập mật khẩu hiện tại'),
  newPassword: passwordField,
});

// --- Mô hình nghiệp vụ mới (1 công ty vận hành nhiều trạm) — xem docs/contracts.md ---

const numberIn = (min, max, message) => z.number({ error: () => message }).gte(min, message).lte(max, message);
const idField = (message) => z.number({ error: () => message }).int(message).positive(message).max(MAX_ID, message);
const textField = (max, message) =>
  z.string({ error: () => message }).trim().min(1, message).max(max, message);

const latField = numberIn(-90, 90, 'Vĩ độ phải từ -90 đến 90');
const lngField = numberIn(-180, 180, 'Kinh độ phải từ -180 đến 180');
const stationNameField = textField(200, 'Hãy nhập tên trạm (tối đa 200 ký tự)');
// Mã trạm IoT gửi lên MQTT (vd "ST01"), khác với name hiển thị — xem contracts.md mục 1.
// Chỉ chữ in hoa/số/gạch dưới: mã này nằm trong mã cổng trên QR (frontend luôn viết hoa, route
// /ports/by-code chỉ nhận [A-Za-z0-9_]) và làm username MQTT, ký tự lạ thì QR không mở được.
const stationCodeField = textField(50, 'Hãy nhập mã trạm (tối đa 50 ký tự)')
  .regex(/^[A-Z0-9_]+$/, 'Mã trạm chỉ gồm chữ in hoa, số và dấu gạch dưới');

// % tiền điện chia cho đối tác mặt bằng
const PARTNER_SHARE_MESSAGE = `Phần chia cho đối tác phải là số nguyên từ 0 đến ${rules.MAX_PARTNER_SHARE_PERCENT}%`;
const partnerShareField = numberIn(0, rules.MAX_PARTNER_SHARE_PERCENT, PARTNER_SHARE_MESSAGE).int(PARTNER_SHARE_MESSAGE);

// Cột công suất chỉ giữ 2 số lẻ, nhận nhiều hơn thì DB làm tròn âm thầm
const POWER_MESSAGE = 'Công suất cổng phải lớn hơn 0 và không quá 360 kW';
const powerField = numberIn(0.01, 360, POWER_MESSAGE)
  .refine((kw) => Math.round(kw * 100) / 100 === kw, 'Công suất chỉ nhận tối đa 2 số lẻ');

const PORTS_MESSAGE = 'Trạm phải có từ 1 đến 50 cổng';

const createStationSchema = z.object({
  name: stationNameField,
  code: stationCodeField,
  lat: latField,
  lng: lngField,
  portsCount: numberIn(1, 50, PORTS_MESSAGE).int(PORTS_MESSAGE).optional(),
  ports: z
    .array(z.object({ maxPowerKw: powerField }, { error: () => PORTS_MESSAGE }), { error: () => PORTS_MESSAGE })
    .min(1, PORTS_MESSAGE)
    .max(50, PORTS_MESSAGE)
    .optional(),
  partnerSharePercent: partnerShareField.optional(),
});

const updateStationSchema = z
  .object({
    name: stationNameField.optional(),
    lat: latField.optional(),
    lng: lngField.optional(),
    partnerSharePercent: partnerShareField.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Cần ít nhất 1 field để cập nhật',
  });

const assignOwnerSchema = z.object({
  ownerId: idField('Đối tác không hợp lệ'),
});

const portServiceSchema = z.object({
  serviceStatus: z.enum(['in_service', 'maintenance'], {
    error: () => 'serviceStatus phải là in_service hoặc maintenance',
  }),
  reason: z
    .string({ error: () => 'Lý do tối đa 500 ký tự' })
    .trim()
    .max(500, 'Lý do tối đa 500 ký tự')
    .optional(),
});

const createBookingSchema = z.object({
  portId: idField('Cổng không hợp lệ'),
});

const cancelBookingSchema = z.object({
  reason: textField(500, 'Lý do phải có 1-500 ký tự').optional(),
});

const forceCloseSchema = z.object({
  energyKwh: numberIn(0, 100000, 'Số kWh phải là số từ 0 trở lên'),
  note: textField(500, 'Hãy nhập ghi chú'),
});

// Luồng sạc 2 chiều (bản 20/12/2026): portCode dạng <mã trạm>-<số cổng>, vd ST01-1
const PORT_CODE_MESSAGE = 'Mã cổng không đúng, ví dụ ST01-1';
const AMOUNT_LIMIT_MESSAGE = 'Số tiền phải là số nguyên từ 1.000đ đến 10.000.000đ';
const AMOUNT_MESSAGE = 'Số tiền phải là số nguyên';
const startSessionSchema = z.object({
  portCode: z
    .string({ error: () => PORT_CODE_MESSAGE })
    .trim()
    .min(3, PORT_CODE_MESSAGE)
    .max(60, PORT_CODE_MESSAGE)
    .regex(/^[A-Za-z0-9_]+-\d+$/, PORT_CODE_MESSAGE),
  amountLimit: numberIn(1000, 10000000, AMOUNT_LIMIT_MESSAGE).int(AMOUNT_LIMIT_MESSAGE).optional(),
});

const topupSchema = z.object({
  amount: z.number({ error: () => AMOUNT_MESSAGE }).int(AMOUNT_MESSAGE).positive(AMOUNT_MESSAGE),
});

const portPowerSchema = z.object({ maxPowerKw: powerField });

const resolveIncidentSchema = z.object({
  note: textField(1000, 'Hãy nhập ghi chú'),
});

const QUESTION_MESSAGE = 'Câu hỏi phải có 1-300 ký tự';
const HISTORY_MESSAGE = 'Lịch sử chat không hợp lệ';
const assistantChatSchema = z.object({
  message: textField(300, QUESTION_MESSAGE),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant'], { error: () => HISTORY_MESSAGE }),
        text: textField(1500, HISTORY_MESSAGE),
      }),
      { error: () => HISTORY_MESSAGE },
    )
    .max(6, HISTORY_MESSAGE)
    .optional(),
});

module.exports = {
  nameField,
  emailField,
  passwordField,
  registerSchema,
  createUserSchema,
  userStatusSchema,
  loginSchema,
  updateUserSchema,
  changePasswordSchema,
  createStationSchema,
  updateStationSchema,
  assignOwnerSchema,
  portServiceSchema,
  createBookingSchema,
  cancelBookingSchema,
  forceCloseSchema,
  startSessionSchema,
  topupSchema,
  portPowerSchema,
  resolveIncidentSchema,
  assistantChatSchema,
};
