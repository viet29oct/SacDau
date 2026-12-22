// Chạy thử luồng sạc 2 chiều trên server dev THẬT, chỉ qua API: nạp ví -> bắt đầu sạc -> mạch sạc
// -> tự ngắt khi hết số tiền chọn -> kiểm số dư. Đặc tả luồng: docs/LUONG_NGHIEP_VU.md.
//
// Điều kiện: docker compose up -d, backend đang chạy (npm run dev) ở http://localhost:3000, trạm ST01 đã có
// trong DB, và mạch đang chạy: npm run fake-station -- --station ST01 (script không gửi bản tin MQTT).
// Cắm súng bằng cách gõ `plug 1` vào fake-station, trước khi chạy hoặc trong 2 phút sau bước "bắt đầu sạc".
// TURNSTILE_SECRET_KEY trong backend/.env phải để trống hoặc là secret test của Cloudflare.
// Ví dưới 20.000đ thì script tạo giao dịch nạp; có ALLOW_DEV_SCRIPTS=1 mới tự gửi IPN giả,
// không thì in link VNPay để trả tay rồi chạy lại.
//
// Dùng: npm run e2e:demo
require('dotenv/config');
const crypto = require('crypto');

const API = `http://localhost:${process.env.PORT ?? 3000}`;
const EMAIL_DOMAIN = '@sacdau.test';
const DRIVER = { name: 'Tài xế E2E', email: `e2e-driver${EMAIL_DOMAIN}`, password: 'matkhau123' };
const PORT_CODE = 'ST01-1';
const AMOUNT_LIMIT = 2000; // ~0,476 kWh ở cổng 22 kW, khoảng 78 giây
const MIN_BALANCE = 20000;
const POLL_MS = 2000;
const POLL_LIMIT_MS = 180 * 1000;
const DONE_STATES = ['finished', 'closed', 'cancelled'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const money = (value) => `${Number(value).toLocaleString('vi-VN')}đ`;

// Mỗi bước in 1 dòng ✓/✗; bước sai thì dừng luôn
class StepError extends Error {}
const pass = (step, detail) => console.log(`✓ ${step}${detail ? `: ${detail}` : ''}`);
const fail = (step, message) => {
  throw new StepError(`✗ ${step}: ${message}`);
};

// Token giả của Cloudflare Turnstile: chỉ qua được khi backend dùng secret test
// (1x0000000000000000000000000000000AA). Để trống TURNSTILE_SECRET_KEY thì backend bỏ qua captcha.
const DUMMY_CAPTCHA_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

const call = async (method, urlPath, body, token) => {
  if (body && urlPath.startsWith('/auth/') && urlPath !== '/auth/refresh') {
    body = { ...body, captchaToken: DUMMY_CAPTCHA_TOKEN };
  }
  const res = await fetch(API + urlPath, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};

const errorOf = (res) => res.body?.error?.message ?? `HTTP ${res.status}`;

// /auth/* chỉ trả token trong cookie HttpOnly: đọc lại từ Set-Cookie rồi gửi bằng header Bearer
const tokenOf = (res) =>
  res.headers.getSetCookie().find((c) => c.startsWith('sd_access='))?.split(';')[0].slice('sd_access='.length);

// Ký giống services/vnpay.js để giả lập IPN (không cần trả tiền thật trên sandbox)
const signVnpay = (params) => {
  const keys = Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort();
  const data = keys.map((k) => `${k}=${encodeURIComponent(String(params[k])).replace(/%20/g, '+')}`).join('&');
  return crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(data, 'utf-8').digest('hex');
};

const login = async () => {
  const step = 'đăng nhập';
  let res;
  try {
    res = await call('POST', '/auth/login', { email: DRIVER.email, password: DRIVER.password });
    // TODO(spec): phiếu chỉ ghi "đăng nhập"; tài khoản e2e chưa có thì đăng ký như script cũ đã làm
    if (res.status === 401) res = await call('POST', '/auth/register', DRIVER);
  } catch (err) {
    fail(step, err.cause?.message ?? err.message);
  }
  const token = res.status < 300 ? tokenOf(res) : null;
  if (!token) fail(step, errorOf(res));
  pass(step, DRIVER.email);
  return token;
};

const getWallet = async (token, step) => {
  const res = await call('GET', '/wallet', null, token);
  if (res.status !== 200) fail(step, errorOf(res));
  return res.body.data;
};

const ensureBalance = async (token) => {
  const step = 'ví';
  let wallet = await getWallet(token, step);
  if (wallet.balance >= MIN_BALANCE) {
    pass(step, `số dư ${money(wallet.balance)}`);
    return wallet.balance;
  }

  const topup = await call('POST', '/wallet/topup', { amount: wallet.minTopup }, token);
  if (topup.status !== 201) fail(`${step} (nạp ${money(wallet.minTopup)})`, errorOf(topup));
  const { paymentUrl } = topup.body.data;
  if (process.env.ALLOW_DEV_SCRIPTS !== '1') {
    fail(step, `số dư ${money(wallet.balance)}, trả tiền nạp qua link rồi chạy lại: ${paymentUrl}`);
  }

  const txnRef = new URL(paymentUrl).searchParams.get('vnp_TxnRef');
  const params = {
    vnp_TxnRef: txnRef,
    vnp_Amount: String(wallet.minTopup * 100),
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: `E2E${topup.body.data.paymentId}`,
  };
  const ipn = await fetch(`${API}/payments/vnpay-ipn?${new URLSearchParams({ ...params, vnp_SecureHash: signVnpay(params) })}`)
    .then((r) => r.json());
  if (ipn.RspCode !== '00') fail(`${step} (IPN giả)`, `RspCode ${ipn.RspCode} ${ipn.Message ?? ''}`);
  wallet = await getWallet(token, step);
  pass(step, `nạp ${money(wallet.minTopup)} qua IPN giả, số dư ${money(wallet.balance)}`);
  return wallet.balance;
};

const startCharging = async (token) => {
  const step = `bắt đầu sạc ${PORT_CODE}`;
  const res = await call('POST', '/sessions', { portCode: PORT_CODE, amountLimit: AMOUNT_LIMIT }, token);
  if (res.status !== 201) fail(step, errorOf(res));
  const session = res.body.data;
  pass(step, `phiên #${session.id}, giá ${money(session.unitPrice)}/kWh, tối đa ${session.maxEnergyKwh} kWh`);
  console.log('  chưa cắm súng thì gõ `plug 1` trên fake-station trong 2 phút');
  return session;
};

const waitUntilDone = async (token, session) => {
  const step = 'chờ mạch sạc xong';
  let state = session.state;
  const deadline = Date.now() + POLL_LIMIT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const res = await call('GET', `/sessions/${session.id}`, null, token);
    if (res.status !== 200) fail(step, errorOf(res));
    const current = res.body.data;
    if (current.state !== state) {
      state = current.state;
      console.log(`  phiên #${session.id}: ${state}`);
    }
    if (DONE_STATES.includes(state)) return current;
  }
  return fail(step, `quá ${POLL_LIMIT_MS / 1000} giây phiên vẫn ${state}`);
};

const main = async () => {
  const token = await login();
  const balanceBefore = await ensureBalance(token);
  const session = await startCharging(token);
  const done = await waitUntilDone(token, session);

  if (done.state === 'cancelled') {
    const hint =
      done.endReason === 'plug_timeout'
        ? 'Gõ `plug 1` trên fake-station rồi chạy lại'
        : 'Hãy bật npm run fake-station -- --station ST01';
    fail('kết quả', `phiên bị huỷ (${done.endReason}). ${hint}`);
  }
  const { balance } = await getWallet(token, 'kết quả');
  const detail = `${done.endReason}, ${done.energyKwh} kWh, tiền điện ${money(done.energyCost)}, số dư ${money(balance)}`;
  if (balanceBefore - done.energyCost !== balance) {
    fail('kết quả', `${detail} — số dư cũ ${money(balanceBefore)} - tiền điện không khớp số dư mới`);
  }
  pass('kết quả', detail);
  console.log('Rút súng trên fake-station (gõ `unplug 1`) để phiên sang closed');
};

main().catch((err) => {
  console.error(err instanceof StepError ? err.message : `✗ lỗi: ${err.message}`);
  process.exitCode = 1;
});
