// Đổi TRUST_PROXY trong .env sang giá trị Express hiểu đúng cho app.set('trust proxy', ...).
// Express coi chuỗi là danh sách IP/subnet: truyền thẳng "true" thì server chết vì "invalid IP address",
// "1" thì bị đọc thành IP 0.0.0.1 nên không tin proxy nào và mọi người dùng chung 1 IP khi rate-limit.
//   trống        -> undefined (không bật, client gửi X-Forwarded-For giả cũng không được tin)
//   true / false -> boolean
//   số           -> số proxy đứng trước app
//   còn lại      -> giữ nguyên chuỗi: loopback, linklocal, uniquelocal, danh sách IP/subnet
function trustProxySetting(raw = process.env.TRUST_PROXY) {
  const value = (raw ?? '').trim();
  if (!value) return undefined;
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

module.exports = { trustProxySetting };
