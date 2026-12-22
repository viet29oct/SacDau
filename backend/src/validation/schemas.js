const { z } = require('zod');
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

// --- Mô hình nghiệp vụ mới (1 công ty vận hành nhiều trạm) — xem docs/contracts.md ---

const latField = z.number({ error: () => 'lat phải là số' }).gte(-90).lte(90);
const lngField = z.number({ error: () => 'lng phải là số' }).gte(-180).lte(180);
const stationNameField = z.string({ error: () => 'name là bắt buộc' }).trim().min(1).max(200);
// Mã trạm IoT gửi lên MQTT (vd "ST01"), khác với name hiển thị — xem contracts.md mục 1.
// Chỉ chữ in hoa/số/gạch dưới: mã này nằm trong mã cổng trên QR (frontend luôn viết hoa, route
// /ports/by-code chỉ nhận [A-Za-z0-9_]) và làm username MQTT, ký tự lạ thì QR không mở được.
const stationCodeField = z
  .string({ error: () => 'code là bắt buộc' })
  .trim()
  .min(1)
  .max(50)
  .regex(/^[A-Z0-9_]+$/, 'Mã trạm chỉ gồm chữ in hoa, số và dấu gạch dưới');

const createStationSchema = z.object({
  name: stationNameField,
  code: stationCodeField,
  lat: latField,
  lng: lngField,
  portsCount: z.number().int().min(1).max(50).optional(),
  ports: z.array(z.object({ maxPowerKw: z.number().positive().max(360) })).min(1).max(50).optional(),
});

const updateStationSchema = z
  .object({
    name: stationNameField.optional(),
    lat: latField.optional(),
    lng: lngField.optional(),
  })
  .refine((data) => data.name !== undefined || data.lat !== undefined || data.lng !== undefined, {
    message: 'Cần ít nhất 1 field để cập nhật',
  });

const assignOwnerSchema = z.object({
  ownerId: z.number({ error: () => 'ownerId là bắt buộc' }).int().positive(),
});

const portServiceSchema = z.object({
  serviceStatus: z.enum(['in_service', 'maintenance'], {
    error: () => 'serviceStatus phải là in_service hoặc maintenance',
  }),
  reason: z.string().trim().max(500).optional(),
});

const isoDateTimeField = (label) =>
  z.string({ error: () => `${label} phải là chuỗi ISO 8601` }).transform((value, ctx) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: 'custom', message: `${label} không hợp lệ` });
      return z.NEVER;
    }
    return date;
  });

// Luật thời gian còn lại (không ở quá khứ, tối đa 7 ngày, 15'-4h, giờ phục vụ) kiểm tra ở
// services/bookings.js -> assertBookingWindow, để dùng chung 1 mốc "now" với phần còn lại của route.
const createBookingSchema = z
  .object({
    portId: z.number({ error: () => 'portId là bắt buộc' }).int().positive(),
    startTime: isoDateTimeField('startTime'),
    endTime: isoDateTimeField('endTime'),
  })
  .refine((data) => data.endTime.getTime() > data.startTime.getTime(), {
    message: 'endTime phải lớn hơn startTime',
    path: ['endTime'],
  });

const cancelBookingSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

const checkInSchema = z.object({
  code: z.string({ error: () => 'code là bắt buộc' }).regex(/^\d{6}$/, 'code phải gồm 6 chữ số'),
  portId: z.number().int().positive().optional(),
  attachSessionId: z.number().int().positive().optional(),
});

const forceCloseSchema = z.object({
  energyKwh: z.number({ error: () => 'energyKwh phải là số' }).min(0).max(100000),
  note: z.string({ error: () => 'note là bắt buộc' }).trim().min(1, 'note là bắt buộc').max(500),
});

// Luồng sạc 2 chiều (bản 20/12/2026): portCode dạng <mã trạm>-<số cổng>, vd ST01-1
const startSessionSchema = z.object({
  portCode: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9_]+-\d+$/),
  amountLimit: z.number().int().min(1000).max(10000000).optional(),
});

const topupSchema = z.object({ amount: z.number().int().positive() });

const portPowerSchema = z.object({ maxPowerKw: z.number().positive().max(360) });

const createPaymentSchema = z.object({
  chargingSessionId: z.number({ error: () => 'chargingSessionId là bắt buộc' }).int().positive(),
});

const markRefundedSchema = z.object({
  note: z.string().trim().min(1).max(500).optional(),
});

const resolveIncidentSchema = z.object({
  note: z.string({ error: () => 'note là bắt buộc' }).trim().min(1, 'note là bắt buộc').max(1000),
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
  createStationSchema,
  updateStationSchema,
  assignOwnerSchema,
  portServiceSchema,
  createBookingSchema,
  cancelBookingSchema,
  checkInSchema,
  forceCloseSchema,
  startSessionSchema,
  topupSchema,
  portPowerSchema,
  createPaymentSchema,
  markRefundedSchema,
  resolveIncidentSchema,
};
