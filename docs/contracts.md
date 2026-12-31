# API & MQTT Contract — SacDau

Đây là **hợp đồng bắt buộc** giữa IoT, Backend, Frontend, GIS. Field đã chốt ở đây **không tự đổi tên/kiểu dữ liệu** — cần đổi gì thì báo nhóm, sửa ở file này trước, rồi cả 3 người sửa code theo, không sửa code trước rồi mới báo.

Khớp với schema DB thật ở `backend/migrations/` (bảng `users`, `stations`, `ports`, `bookings`, `charging_sessions`, `telemetry`, `audit_logs`, `payments`, `incidents`). Lý do đằng sau từng luật: `docs/LUONG_NGHIEP_VU.md`.

> **Bản 20/12/2026 (mạch 2 chiều, ví, QR)** thay luồng cọc + check-in. Bảng thêm: `device_commands`, `wallet_transactions`, `price_tiers`.
>
> Số dư ví nằm ở `users.wallet_balance` (số nguyên VNĐ). Sổ `wallet_transactions` chỉ thêm, không sửa/xoá, mỗi dòng có `balance_after`. Đổi số dư phải khoá dòng user (`SELECT … FOR UPDATE`). Mọi transaction khoá theo thứ tự cổng → lượt giữ → phiên → user.

---

## 0. Quy ước chung (áp dụng cho mọi API)

| Quy ước | Giá trị |
|---|---|
| Format field trong JSON (API) | `camelCase` (ví dụ `powerKw`, `stationId`) |
| Format cột trong DB | `snake_case` — **backend chịu trách nhiệm map 2 chiều** |
| Ngày giờ | chuỗi ISO 8601, luôn có timezone UTC (`Z`). Lọc theo ngày tính theo giờ Việt Nam (UTC+7) |
| Số | kiểu `number` thật trong JSON, không gửi dạng string |
| Tiền | số nguyên VNĐ, giá bán đã gồm VAT |
| Điện năng | kWh, tối đa 3 số lẻ |
| Xác thực | Trình duyệt: cookie HttpOnly do backend đặt (`sd_access`, `sd_refresh`), frontend gọi API với `credentials: 'include'`. Script/test/client không phải trình duyệt: `Authorization: Bearer <accessToken>`. Chi tiết ở mục 4 "Tài khoản" |
| Response envelope | xem mục 2 — **mọi** endpoint REST phải trả đúng khung này (trừ 3 route VNPay ở mục 4) |

---

## 1. MQTT — 2 chiều giữa trạm và server

| Topic | Chiều | Dùng để | QoS |
|---|---|---|---|
| `stations/{stationId}/status` | mạch → server | trạng thái và số đo từng cổng | 0 |
| `stations/{stationId}/cmd` | server → mạch | lệnh điều khiển | 1, **không retain** |
| `stations/{stationId}/ack` | mạch → server | trả lời lệnh | 0 |

Mạch kết nối với clean session và subscribe lại `cmd` sau **mỗi** lần kết nối. Nhờ không retain và clean session, lệnh cũ không chạy lại khi mạch online lại.

### 1.1. `status` (mạch → server)

```json
{
  "stationId": "ST01",
  "portId": 1,
  "status": "charging",
  "sessionId": 7,
  "stopReason": null,
  "powerKw": 7.4,
  "energyKwh": 1.234,
  "temperature": 29.5,
  "humidity": 62.0,
  "timestamp": "2026-12-20T10:00:00Z"
}
```

| Field | Kiểu | Giá trị hợp lệ | Ghi chú |
|---|---|---|---|
| `stationId` | string | ví dụ `"ST01"` | mã trạm (`stations.code`), **phải trùng** `{stationId}` trên topic |
| `portId` | number | số nguyên ≥ 1 | khớp `ports.port_number` |
| `status` | string enum | `idle` \| `plugged` \| `charging` \| `finished` \| `fault` | xem bảng dưới |
| `sessionId` | number \| null | | lấy từ lệnh `start`; giữ tới khi bản tin kết thúc phiên đã gửi được |
| `stopReason` | string \| null | `energy_limit` \| `remote_stop` \| `offline_timeout` \| `unplugged` \| `over_temp` \| `fault` \| `plug_timeout` | vì sao ngắt; `null` khi chưa ngắt. Giữ trong RAM tới phiên sau |
| `powerKw` | number | 0 – 360 | công suất hiện tại |
| `energyKwh` | number | ≥ 0 | điện năng của phiên `sessionId`, **chỉ tăng**, về `0` khi nhận `start` mới |
| `temperature` | number \| null | | không có cảm biến/đọc lỗi thì gửi `null` |
| `humidity` | number \| null | 0 – 100 (%) | tuỳ chọn |
| `timestamp` | string \| null | ISO 8601 UTC | chưa đồng bộ NTP thì gửi `null` |

| `status` | Relay | Nghĩa |
|---|---|---|
| `idle` | ngắt | chưa cắm súng / đã rút súng (gửi trong ≤ 5 giây sau khi rút) |
| `plugged` | ngắt | đã cắm súng, chưa có lệnh sạc |
| `charging` | **đóng** | đang cấp điện. **Đổi nghĩa:** trước 20/12/2026 `charging` là "súng đang cắm" |
| `finished` | ngắt | đã dừng sạc, súng vẫn cắm |
| `fault` | ngắt | lỗi thiết bị hoặc quá nhiệt |

**Tần suất:** gửi **ngay khi đổi trạng thái**, và định kỳ ≤ 10 giây/lần. Quá 60 giây không có bản tin → backend coi cổng là offline.

### 1.2. `cmd` (server → mạch)

```json
{ "commandId": "5f0c1b1e-7a52-4c52-9f0b-0c7a0f6f1a11", "portId": 1, "action": "start", "sessionId": 7, "maxEnergyKwh": 7.142, "maxPowerKw": 22 }
```

| `action` | Field kèm theo | Mạch làm gì |
|---|---|---|
| `start` | `sessionId`, `maxEnergyKwh`, `maxPowerKw` | Đã cắm súng → đóng relay ngay. Chưa cắm → chờ 120 giây, cắm vào thì đóng; quá giờ thì bỏ, báo `stopReason: "plug_timeout"` |
| `stop` | `sessionId` | Ngắt relay nếu đang chạy đúng phiên đó |
| `reserve` | — | Bật LED xanh dương. Còn lượt giữ thì server gửi lại mỗi 30 giây với `commandId` cũ, để mạch vừa khởi động lại bật lại đèn |
| `release` | — | Tắt LED xanh dương |

- `commandId` là UUID. Nhận lại `commandId` vừa xử lý → không chạy lại, chỉ gửi lại ack.
- `maxPowerKw`: trên Wokwi biến trở quét từ 0 tới giá trị này.
- Bản tin dài hơn 256 byte: mạch phải tăng buffer của PubSubClient lên 512.

### 1.3. `ack` (mạch → server)

```json
{ "commandId": "5f0c1b1e-7a52-4c52-9f0b-0c7a0f6f1a11", "portId": 1, "result": "accepted", "reason": null }
```

`result` ∈ `accepted` \| `rejected`. `reason` khi từ chối: `fault` \| `over_temp` \| `busy` \| `wrong_session` \| `bad_command`.

Ack gửi QoS 0 nên có thể mất. Backend coi bản tin `status` khớp `sessionId` là bằng chứng tương đương. Quá **10 giây** không có cả hai → lệnh hết hạn (`device_commands`, job quét mỗi 2 giây và ngay khi server khởi động).

### 1.4. Mạch tự ngắt, không chờ server

| Điều kiện | `status` | `stopReason` |
|---|---|---|
| `energyKwh` ≥ `maxEnergyKwh` | `finished` | `energy_limit` |
| Mất kết nối broker liên tục > 10 phút | `finished` | `offline_timeout` |
| Nhiệt độ ≥ 80°C | `fault` | `over_temp` |
| Rút súng khi đang sạc | `idle` | `unplugged` |

### 1.5. Xác thực broker

Mỗi trạm 1 tài khoản MQTT, **username = mã trạm**. Không cho kết nối ẩn danh. Cách tạo tài khoản: `mosquitto/README.md`.

| Tài khoản | Ghi | Đọc |
|---|---|---|
| `<mã trạm>` (`%u`) | `stations/%u/status`, `stations/%u/ack` | `stations/%u/cmd` |
| `sacdau_backend` | `stations/+/cmd` | `stations/+/status`, `stations/+/ack` |

### 1.6. Quy tắc xử lý trên backend

Luồng đầy đủ: `docs/LUONG_NGHIEP_VU.md` mục 5–8.

1. Payload sai schema, `stationId` khác mã trạm trên topic, hoặc cổng không tồn tại → bỏ, ghi log.
2. Luôn `INSERT` vào `telemetry` (`recorded_at` = `timestamp` của thiết bị nếu lệch ≤ 5 phút so với giờ server, ngược lại = giờ server), cập nhật `ports.status` và `ports.last_seen_at`.
3. `charging` mà phiên `sessionId` không ở trạng thái được sạc (lạ, đã huỷ, đã chốt, đã yêu cầu dừng) → gửi `stop`. Thiếu `sessionId` → firmware cũ, không mở phiên, ghi log.
4. `energy_kwh = max(cũ, mới)`; tăng vượt `maxPowerKw` của cổng × (thời gian từ lần nhận số điện gần nhất + 10 giây) → bỏ giá trị, gắn `needsReview`.
5. `finished`/`fault`/`idle` khớp `sessionId` → chốt tiền điện, trừ ví. `fault` và `idle` đóng luôn phiên. Lệnh gửi đi **sau khi** transaction đã commit.
6. Sự cố theo điều kiện vận hành (chỉ cảnh báo): `temperature` ≥ 60°C → `overheat`; `humidity` ≥ 85% → `high_humidity`; đang `charging` mà trong 60 giây gần nhất công suất nhảy ≥ 3 lần → `power_unstable`. 2 bản tin liền nhau lệch ≥ max(3 kW, 15% công suất cổng) là một bước; các bước liên tiếp cùng chiều tính chung 1 lần nhảy. Phục hồi (`recoveredAt`) khi nhiệt độ < 55°C, độ ẩm < 80%, hoặc 60 giây không còn lần nhảy nào. Ngưỡng ở `backend/src/config/rules.js`.
7. Sau mỗi bước, phát sự kiện WebSocket (mục 1b).

**Khi chưa có mạch:** `npm run fake-station` trong `backend/` đóng vai mạch, nhận lệnh và trả lời như trên.

---

## 1b. WebSocket — đẩy trạng thái real-time (Backend → Frontend)

Đường dẫn: `ws://<host>/ws`. Không theo envelope mục 2. Mỗi message có dạng `{ "event": "...", "payload": { ... } }`.

**Kênh công khai** (không cần token):

| Event | Payload | Khi nào phát |
|---|---|---|
| `port:update` | `{ stationId, portId, status, serviceStatus, powerKw, online, recordedAt }` | Mỗi khi backend nhận bản tin MQTT của cổng, watchdog đánh cổng offline, hoặc bật/tắt bảo trì. `stationId` là mã trạm, `portId` là `ports.id` |
| `port:hold` | `{ stationId, portId, reservedUntil }` | Khi cổng có người giữ, hoặc hết giữ (`reservedUntil: null`). Không kèm người giữ |

**Kênh có xác thực:** trình duyệt mở `/ws` sẽ tự gửi cookie `sd_access`; backend xác thực ngay lúc handshake (chỉ khi `Origin` nằm trong `FRONTEND_URL`). Client không phải trình duyệt gửi `{ "type": "auth", "token": "<accessToken>" }` sau khi kết nối. Thành công thì server trả `{ "event": "auth:ok", "payload": { "userId", "role" } }`; token sai/hết hạn thì đóng kết nối mã `4401` (trình duyệt gọi `/auth/refresh` rồi kết nối lại). Mã `4000`: tài khoản vừa đổi mật khẩu, nối lại bằng cookie/token hiện có.

| Event | Payload | Ai nhận |
|---|---|---|
| `session:update` | object `ChargingSession` (mục 3) | Tài xế sở hữu phiên, đối tác lúc phiên bắt đầu, admin |
| `wallet:update` | `{ balance, transaction: WalletTransaction }` | Chính tài xế |
| `alert` | `{ type, stationId, portId, sessionId?, message }` — `type` ∈ `unexpected_charging` \| `vehicle_full` \| `idle_fee_started` \| `port_offline` \| `port_fault` \| `port_overheat` \| `port_high_humidity` \| `port_power_unstable` | Đối tác của trạm + admin; `vehicle_full`/`idle_fee_started` gửi thêm cho tài xế của phiên |

`alert` loại `unexpected_charging` phát khi mạch báo `charging` với `sessionId` server không có.

---

## 2. REST API — response envelope (bắt buộc cho mọi endpoint)

**Thành công:**

```json
{ "success": true, "data": { }, "error": null }
```

**Lỗi:**

```json
{ "success": false, "data": null, "error": { "code": "STATION_NOT_FOUND", "message": "Không tìm thấy trạm" } }
```

`error.details` (tuỳ chọn) — dữ liệu kèm theo để client xử lý tiếp, vd `INSUFFICIENT_BALANCE` trả `{ balance, minBalance, minTopup }`.

### Danh sách `error.code` chuẩn (không tự đặt code mới ngoài danh sách, muốn thêm phải báo nhóm)

| Code | HTTP status | Khi nào dùng |
|---|---|---|
| `VALIDATION_ERROR` | 400 (413 khi body quá 100 KB) | Body/query không đúng định dạng hoặc vi phạm luật thời gian (thời lượng, giờ phục vụ...) |
| `UNAUTHORIZED` | 401 | Thiếu token, token sai/hết hạn, hoặc tài khoản đã bị khoá/xoá |
| `FORBIDDEN` | 403 | Có token nhưng không đủ quyền (RBAC) hoặc không sở hữu tài nguyên (chống IDOR) |
| `WRONG_PASSWORD` | 400 | `/users/me/password`: mật khẩu hiện tại không đúng |
| `ACCOUNT_DISABLED` | 403 | Đăng nhập đúng mật khẩu nhưng tài khoản đã bị admin khoá |
| `NOT_FOUND` | 404 | ID không tồn tại (generic) |
| `STATION_NOT_FOUND` | 404 | Riêng cho `/stations/:id` |
| `PAYMENT_NOT_FOUND` | 404 | Riêng cho `/payments/:id` |
| `EMAIL_ALREADY_EXISTS` | 409 | Đăng ký hoặc đổi email trùng với tài khoản khác |
| `STATION_CODE_ALREADY_EXISTS` | 409 | `POST /stations` với `code` đã tồn tại |
| `STATION_NOT_OPERATIONAL` | 409 | Sạc/giữ trụ ở trạm đã ngừng hoạt động |
| `STATION_IN_USE` | 409 | Ngừng hoạt động trạm khi còn phiên đang mở hoặc lượt giữ trụ |
| `OWNER_HAS_STATIONS` | 409 | Khoá tài khoản đối tác đang gắn với trạm |
| `PORT_UNAVAILABLE` | 409 | Cổng đang bảo trì, `fault`, offline hoặc đang có phiên khác |
| `PORT_RESERVED` | 409 | Cổng đang được người khác giữ, kèm `error.details = { reservedUntil }` |
| `INSUFFICIENT_BALANCE` | 409 | Số dư ví dưới 20.000đ khi bắt đầu sạc hoặc giữ trụ |
| `BOOKING_CONFLICT` | 409 | Cổng vừa có người khác giữ |
| `BOOKING_LIMIT_REACHED` | 409 | Đang giữ trụ khác, hoặc đã giữ mà không sạc đủ 90 phút trong 24h |
| `BOOKING_CANCEL_NOT_ALLOWED` | 400 | Huỷ lượt giữ trụ đã kết thúc |
| `SESSION_ACTION_NOT_ALLOWED` | 409 | Thao tác lên phiên không hợp lệ ở trạng thái hiện tại (đang có phiên khác, phiên đã đóng, số kWh ngoài giới hạn...) |
| `PAYMENT_IN_PROGRESS` | 409 | Nạp tiền khi đã có giao dịch `pending` chưa hết hạn (lấy lại link cũ qua `/checkout`) |
| `CAPTCHA_FAILED` | 400 | `/auth/login`, `/auth/register`: thiếu `captchaToken`, hoặc Cloudflare Turnstile báo token sai/hết hạn/đã dùng |
| `TOO_MANY_REQUESTS` | 429 | Vượt giới hạn tần suất (`/auth/login`, `/auth/register`, `/users/me/password`, `/assistant/chat`) |
| `CAPTCHA_UNAVAILABLE` | 503 | `/auth/login`, `/auth/register`: không gọi được Cloudflare Turnstile để kiểm token (chặn, không cho qua) |
| `ASSISTANT_UNAVAILABLE` | 503 | `/assistant/chat`: chưa cấu hình `GEMINI_API_KEY`, Gemini lỗi, quá giờ hoặc hết hạn mức. Frontend trả lời bằng bộ luật có sẵn |
| `DB_UNAVAILABLE` | 500 | Riêng cho `/health`: không kết nối được DB (không trả chi tiết lỗi) |
| `INTERNAL_ERROR` | 500 | Lỗi server không xác định |

---

## 3. Object chuẩn (JSON trả về từ API — đã map sang camelCase)

### User

```json
{ "id": 1, "name": "Nguyễn Văn A", "email": "a@example.com", "role": "driver", "isActive": true }
```

`role` ∈ `driver` \| `owner` \| `admin`. **Không bao giờ** trả `passwordHash` ra API.

### Station

```json
{
  "id": 1,
  "name": "Trạm Cầu Giấy",
  "ownerId": 2,
  "isActive": true,
  "location": { "lat": 21.0368, "lng": 105.7829 },
  "ports": [Port],
  "createdAt": "2026-10-01T00:00:00Z"
}
```

`location` map từ cột `geom` (PostGIS) qua `ST_X`/`ST_Y`. `ownerId` = đối tác mặt bằng admin gắn, `null` là trạm công ty tự vận hành. Mã trạm lộ ra qua `Port.code` vì nó in trên QR dán ở trụ; biết mã không giả được bản tin, vì broker đòi mật khẩu trạm.

Các route quản lý trạm (`/stations/managed`, tạo/sửa/ngừng/gắn đối tác) trả thêm `partnerSharePercent` (% tiền điện chia cho đối tác). `GET /stations` và `GET /stations/:id` công khai nên không có field này.

### Port

```json
{
  "id": 10, "stationId": 1, "portNumber": 1, "code": "ST01-1",
  "maxPowerKw": 22, "pricePerKwh": 4200,
  "prices": { "offPeak": 3200, "normal": 4200, "peak": 6200 },
  "nextPrice": { "pricePerKwh": 6200, "from": "2026-12-21T10:30:00Z" },
  "status": "plugged", "serviceStatus": "in_service",
  "online": true, "lastSeenAt": "2026-12-20T08:00:00Z",
  "reservedUntil": null
}
```

- `code` = `<mã trạm>-<số cổng>`, nội dung QR là `<tên miền>/sac/<code>`.
- `status` ∈ `idle` \| `plugged` \| `charging` \| `finished` \| `fault` — trạng thái thiết bị báo lên.
- `serviceStatus` ∈ `in_service` \| `maintenance` — do đối tác hoặc admin đặt.
- `prices` = 3 giá theo bậc công suất. `pricePerKwh` = giá đang áp dụng lúc trả response. `nextPrice` = giá của khung kế tiếp và giờ bắt đầu. Khung giờ: `GET /config`.
- `online` = có bản tin trong 60 giây gần nhất (cổng chưa từng gửi → `false`).
- `reservedUntil` = giờ hết hạn của lượt giữ đang có hiệu lực, `null` khi không ai giữ. Người giữ biết đó là lượt của mình qua `GET /bookings/me`.

### PriceTier

```json
{ "minPowerKw": 22, "prices": { "offPeak": 3200, "normal": 4200, "peak": 6200 } }
```

Cổng lấy bậc có `minPowerKw` lớn nhất mà không vượt `maxPowerKw` của cổng. Luôn có bậc `minPowerKw = 0`.

### Booking — lượt giữ trụ

```json
{
  "id": 5, "userId": 1, "portId": 10,
  "stationId": 1, "stationName": "Trạm Cầu Giấy", "portCode": "ST01-1",
  "startTime": "2026-12-20T08:00:00Z", "endTime": "2026-12-20T08:30:00Z",
  "status": "confirmed", "cancelReason": null, "createdAt": "2026-12-20T08:00:00Z"
}
```

`status` ∈ `confirmed` (đang giữ) \| `completed` (đã sạc) \| `cancelled` \| `no_show` (hết hạn). Server đóng lượt quá giờ trễ tối đa 30 giây, nên client phải so thêm `endTime`.

### ChargingSession

```json
{
  "id": 7, "userId": 1, "portId": 10, "state": "closed",
  "startedAt": "2026-12-20T08:02:00Z", "finishedAt": "2026-12-20T08:40:00Z", "endedAt": "2026-12-20T09:05:00Z",
  "unitPrice": 4200, "prices": { "offPeak": 3200, "normal": 4200, "peak": 6200 },
  "amountLimit": 50000, "maxEnergyKwh": 11.904,
  "energyKwh": 11.904, "energyCost": 49997,
  "energyBands": [{ "band": "normal", "pricePerKwh": 4200, "energyKwh": 11.904, "cost": 49997 }],
  "idleMinutes": 10, "idleFee": 10000, "cost": 59997,
  "needsReview": false, "endReason": "energy_limit"
}
```

- `state` ∈ `starting` \| `charging` \| `finished` (đã dừng, chưa rút súng) \| `closed` (đã rút súng, hoặc trụ báo lỗi) \| `cancelled` (không bắt đầu được).
- `amountLimit` = mức tiền thực dùng, sau khi đã so với số dư ví.
- `unitPrice` = giá lúc bắt đầu. `prices` = 3 giá chụp lúc bắt đầu, `null` nếu phiên cũ không có giá.
- `energyBands` = kWh và tiền điện theo từng khung giờ, chỉ gồm khung có điện, thứ tự `offPeak`, `normal`, `peak`. Có cả lúc đang sạc: tổng `cost` là tiền tạm tính. Khi `energyCost` đã chốt thì tổng `cost` đúng bằng `energyCost`. Phiên cũ dồn hết vào `normal`.
- `cost` = `energyCost + idleFee`. `energyCost` chốt lúc dừng sạc; `idleFee`, `endedAt` chốt lúc rút súng. Chưa chốt thì `null`.
- `idleMinutes` = số phút bị tính phí, đã trừ 15 phút ân hạn. Chỉ khác 0 khi `endReason` là `energy_limit`, `user_stop` hoặc `vehicle_full`.
- `endReason` ∈ `energy_limit` \| `user_stop` \| `staff_stop` \| `vehicle_full` \| `unplugged` \| `offline_timeout` \| `over_temp` \| `device_fault` \| `device_restart` \| `lost_signal` \| `manual_close` \| `no_response` \| `start_rejected` \| `plug_timeout`. Câu hiện cho tài xế: `LUONG_NGHIEP_VU.md` mục 5, 6. Phiên trước 20/12/2026 có thể mang `device_idle`.
- Kèm `stationId`, `stationName`, `portCode` (để hiện lịch sử không cần gọi thêm) và `stopRequestedAt` (`null` khi chưa bấm Dừng).

### WalletTransaction

```json
{
  "id": 91, "type": "charge", "amount": -49997, "balanceAfter": 50003,
  "sessionId": 7, "paymentId": null, "note": null, "createdAt": "2026-12-20T08:40:00Z"
}
```

`type` ∈ `topup` \| `charge` \| `idle_fee` \| `adjustment`. `amount` dương là cộng, âm là trừ.

### Payment

```json
{
  "id": 1, "purpose": "wallet_topup", "amount": 50000, "status": "success",
  "vnpayTxnRef": "SACDAU17918230000", "vnpayTransactionNo": "14231456",
  "paidAt": "2026-12-20T08:00:00Z", "createdAt": "2026-12-20T07:58:00Z"
}
```

`status` ∈ `pending` \| `success` \| `failed`. Giao dịch cũ có thể mang `purpose` `booking_deposit` hoặc `session`.

### Incident

```json
{
  "id": 3, "portId": 10, "stationId": 1, "stationName": "Trạm Cầu Giấy", "portNumber": 1,
  "type": "overheat", "detail": "Nhiệt độ 72.5°C (ngưỡng 60°C)",
  "openedAt": "...", "recoveredAt": "...", "resolvedAt": null, "resolvedBy": null, "note": null
}
```

`type` ∈ `fault` \| `offline` \| `overheat` \| `high_humidity` \| `power_unstable` (3 loại sau: mục 1, quy tắc 6). `detail` = giá trị đo lúc mở/mở lại sự cố, `null` với `fault`/`offline`. `recoveredAt` = lúc thiết bị báo bình thường trở lại; `resolvedAt` = lúc đối tác/admin đóng sự cố.

### AssistantReply

```json
{
  "reply": "Quá 15 phút sau khi sạc xong mà chưa rút súng thì bắt đầu tính phí chiếm chỗ.",
  "sources": ["Phí chiếm chỗ tính thế nào"],
  "cards": [{ "type": "wallet", "balance": 120000, "minBalance": 20000 }]
}
```

- `reply` là chữ thuần, không có HTML, Markdown hay link.
- `sources` = tiêu đề các đoạn tài liệu mà câu trả lời dựa vào, rỗng nếu chỉ dùng dữ liệu trạm hoặc giá.
- `cards` = dữ liệu riêng của người hỏi, backend lấy từ DB và trả thẳng cho web, **không gửi cho Gemini**. Mỗi loại tối đa 1 thẻ:
  - `{ "type": "wallet", "balance", "minBalance" }`
  - `{ "type": "session", "session": ChargingSession | null }` — phiên mới nhất
  - `{ "type": "hold", "hold": Booking | null }` — lượt giữ đang có hiệu lực

---

## 4. Danh sách endpoint

### Tài khoản — `/auth`, `/users`

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| POST | `/auth/register` | `{ name, email, password, captchaToken }` — luôn tạo `driver` (field `role` nếu gửi chỉ chấp nhận `"driver"`) | `{ user }` + đặt cookie |
| POST | `/auth/login` | `{ email, password, captchaToken }` | `{ user }` + đặt cookie |
| POST | `/auth/refresh` | — (đọc cookie `sd_refresh`) | `{ user }` + đặt lại cookie `sd_access`. Lỗi `401` (token hỏng hoặc hết hạn, tài khoản bị khoá hoặc đã xoá) thì xoá cả 2 cookie; lỗi khác (vd `500`) giữ nguyên cookie để gọi lại được |
| POST | `/auth/logout` | — | `null`, xoá cả 2 cookie |
| GET | `/users/me` | — | `User` |
| GET | `/users` *(admin)* | — | `User[]` |
| POST | `/users` *(admin)* | `{ name, email, password, role }` — `role` ∈ `driver`/`owner` | `User` |
| PATCH | `/users/me/password` | `{ currentPassword, newPassword }` — mật khẩu mới 8–72 ký tự, khác mật khẩu hiện tại; tối đa 10 lần / 15 phút / tài khoản | `User` + đặt lại cả 2 cookie. Mọi token cũ của tài khoản hết giá trị, WebSocket đang mở bị đóng mã `4000` |
| PATCH | `/users/:id` *(chính chủ hoặc admin)* | `{ name?, email? }` | `User` |
| PATCH | `/users/:id/status` *(admin)* | `{ isActive }` — khoá thì huỷ luôn lượt giữ trụ của người đó | `User` |

`captchaToken`: token Cloudflare Turnstile lấy từ widget trên trang, dùng được một lần (gửi lỗi thì lấy token mới). Backend chỉ đòi khi có `TURNSTILE_SECRET_KEY`; để trống thì field này bị bỏ qua. Riêng `NODE_ENV=production` mà để trống thì server không khởi động.

Access token 15 phút, refresh token 7 ngày. Mỗi request có token, backend đọc lại `is_active`, `role` và `token_version` từ DB. Token mang `ver` = `token_version` lúc ký; lệch với DB (đã đổi mật khẩu) thì `401`.

Token không bao giờ nằm trong body response, JS của trang không đọc được:

| Cookie | Chứa | Thuộc tính |
|---|---|---|
| `sd_access` | access token | `HttpOnly; SameSite=Strict; Path=/`, cookie phiên (token bên trong vẫn hết hạn sau 15 phút, khi đó server trả 401/4401 để frontend refresh) |
| `sd_refresh` | refresh token | `HttpOnly; SameSite=Strict; Path=/auth`, chỉ gửi tới `/auth/*` |

`Secure` bật khi `NODE_ENV=production` hoặc request đi qua HTTPS (sau nginx/cloudflared). Frontend và API phải cùng site (vd `example.vn` và `api.example.vn`, hoặc `localhost` khác cổng), không thì trình duyệt không gửi cookie `SameSite=Strict`.

Chống CSRF: request `POST`/`PATCH`/`PUT`/`DELETE` có mang cookie xác thực mà header `Origin` không nằm trong `FRONTEND_URL` thì bị `403 FORBIDDEN`. Có cả header `Authorization` lẫn cookie thì backend dùng header.

Lấy token cho script/test: đọc `Set-Cookie` của `/auth/login` rồi gửi bằng header `Authorization: Bearer`.

### Trạm & cổng — `/stations`, `/ports`

| Method | Path | Body/Query | `data` trả về |
|---|---|---|---|
| GET | `/stations` | `?near=lat,lng&radiusKm=` (tuỳ chọn) — public, chỉ trạm active | `Station[]` |
| GET | `/stations/managed` *(owner/admin)* | — đối tác: trạm được gắn; admin: tất cả (kể cả ngừng hoạt động) | `Station[]` |
| GET | `/stations/:id` | public — trạm đã ngừng hoạt động trả `404 STATION_NOT_FOUND` (admin xem qua `/stations/managed`) | `Station` |
| POST | `/stations` *(admin)* | `{ name, code, lat, lng, ports: [{ maxPowerKw }], partnerSharePercent? }` — cổng đánh số từ 1 theo thứ tự; `partnerSharePercent` là số nguyên 0–50, mặc định 18. Bán dưới giá sàn → `VALIDATION_ERROR` | `Station` |
| PATCH | `/ports/:id` *(admin)* | `{ maxPowerKw }` — không đổi được khi cổng đang có phiên hoặc có người giữ (`PORT_UNAVAILABLE`), hoặc khi bậc giá mới dưới giá sàn (`VALIDATION_ERROR`) | `Port` |
| GET | `/ports/by-code/:code` | public — cho trang QR; mã sai hoặc trạm ngừng hoạt động → `404 NOT_FOUND` | `{ port: Port, station: { id, name, location } }` |
| GET | `/price-tiers` | public | `PriceTier[]` |
| PUT | `/price-tiers` *(admin)* | `PriceTier[]` — thay cả bảng, có audit log. Có cổng nào bán dưới giá sàn → `VALIDATION_ERROR`, không lưu gì | `PriceTier[]` |
| PATCH | `/stations/:id` *(admin)* | `{ name?, lat?, lng?, partnerSharePercent? }` | `Station` |
| DELETE | `/stations/:id` *(admin)* | — ngừng hoạt động (soft), `409 STATION_IN_USE` nếu còn phiên mở hoặc lượt giữ trụ | `Station` |
| PATCH | `/stations/:id/assign-owner` *(admin)* | `{ ownerId }` — tài khoản `owner` đang active | `Station` |
| PATCH | `/ports/:id/service` *(đối tác của trạm/admin)* | `{ serviceStatus, reason? }` — bật bảo trì thì lượt giữ trên cổng bị huỷ | `{ port: Port }` |
| GET | `/stations/:id/sessions` *(đối tác của trạm/admin)* | — | `ChargingSession[]`; đối tác chỉ nhận phiên bắt đầu lúc mình giữ trạm |

### Phiên sạc — `/sessions`

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| POST | `/sessions` *(driver)* | `{ portCode, amountLimit? }` — `amountLimit` từ 1.000đ, mặc định 100.000đ | `201` `ChargingSession` ở trạng thái `starting` |
| POST | `/sessions/:id/stop` *(chủ phiên / đối tác của trạm / admin)* | — | `202` `ChargingSession` (đã ghi nhận yêu cầu, chưa chắc mạch đã ngắt) |
| GET | `/sessions/me` | — | `ChargingSession[]` của chính mình |
| GET | `/sessions/:id` *(chủ phiên / đối tác lúc phiên bắt đầu / admin)* | — | `ChargingSession` |
| POST | `/sessions/:id/force-close` *(admin)* | `{ energyKwh, note }` | `ChargingSession` |

`POST /sessions` và `/stop` trả về ngay, không chờ mạch. Kết quả đến qua `session:update`: `charging` là bắt đầu được, `cancelled` kèm `endReason` là không; sau khi dừng là `finished` hoặc `closed`.

**Dự phòng khi WebSocket rớt (bắt buộc với trang `/sac/:code`):** gọi lại `GET /sessions/:id` khi WebSocket nối lại, khi trang hiện lại (`visibilitychange`), và mỗi 5 giây trong lúc phiên còn `starting` hoặc đang chờ dừng. Mở lại trang mà không biết id thì tìm phiên chưa đóng trong `GET /sessions/me`.

**Luật bắt đầu** (thứ tự và lý do: `LUONG_NGHIEP_VU.md` mục 5): `STATION_NOT_OPERATIONAL` → `PORT_UNAVAILABLE` → `PORT_RESERVED` → `SESSION_ACTION_NOT_ALLOWED` (đang có phiên khác) → `INSUFFICIENT_BALANCE`.

**Luật dừng:** phiên `starting` hoặc `charging`; gọi lại khi đã yêu cầu dừng thì trả phiên hiện tại, không lỗi. Phiên `finished`/`closed`/`cancelled` → `SESSION_ACTION_NOT_ALLOWED`.

**`force-close`** chỉ khi phiên đang mở và (cổng offline hoặc phiên `needsReview`); `energyKwh` trong `[số đo cuối, min(số đo cuối + maxPowerKw × thời gian mất tín hiệu, maxEnergyKwh)]`; sai → `SESSION_ACTION_NOT_ALLOWED` kèm `error.details = { minEnergyKwh, maxEnergyKwh }`. Cận trên cũng không vượt số kWh mà `amountLimit` còn trả được theo giá các khung đã qua.

**Giá sàn** (`LUONG_NGHIEP_VU.md` mục 3): câu lỗi `VALIDATION_ERROR` ghi tên trạm, khung giờ và giá tối thiểu, kèm `error.details = { stationName, band, minPrice }` (`stationName` là `null` khi giá thấp hơn cả giá vốn điện).

### Ví — `/wallet`

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| GET | `/wallet` *(driver)* | — | `{ balance, minBalance, minTopup, maxTopup, transactions: WalletTransaction[] }` (50 giao dịch mới nhất) |
| POST | `/wallet/topup` *(driver)* | `{ amount }` — từ `minTopup` tới `maxTopup`, ngoài khoảng → `VALIDATION_ERROR` | `{ paymentId, paymentUrl }` |

`minTopup` = max(20.000, 20.000 − `balance`). `maxTopup` = min(5.000.000, 10.000.000 − `balance`); nhỏ hơn `minTopup` nghĩa là ví đã gần trần, chưa nạp thêm được. Giao dịch nạp hết hạn sau 15 phút; hết hạn mà chưa có IPN thì vẫn `pending` tới khi server hỏi được VNPay bằng `querydr` (`LUONG_NGHIEP_VU.md` mục 9).

### Thanh toán — `/payments` (VNPay sandbox)

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| GET | `/payments/:id` *(người trả / admin)* | — | `Payment` |
| GET | `/payments/:id/checkout` *(người trả)* | — | `{ paymentUrl }` — đúng link cũ khi còn `pending` và chưa hết hạn; giao dịch đã xong → `400 VALIDATION_ERROR` |

**2 route đặc biệt — KHÔNG theo envelope chuẩn** (định dạng do VNPay quy định):

- `GET /payments/vnpay-return` — VNPay redirect **trình duyệt** về đây. Backend verify chữ ký rồi **redirect** về frontend (`/payment-result?status=success|failed&txnRef=...`). **Không cập nhật DB** ở route này (người dùng có thể sửa URL).
- `GET /payments/vnpay-ipn` — VNPay **server** gọi ngầm bằng **GET** để xác nhận giao dịch thật. Backend verify chữ ký, **so số tiền** với giao dịch đã lưu, cộng ví, rồi trả đúng format VNPay: `{ "RspCode": "00", "Message": "Confirm Success" }`. Mã lỗi: `97` sai chữ ký, `01` không thấy giao dịch, `04` sai số tiền, `02` đã xử lý (không cộng lần 2), `99` server lỗi bất ngờ (chưa ghi nhận gì, vẫn HTTP 200). Giao dịch đã `failed` vì hết hạn mà VNPay báo đã trả → vẫn cộng ví.

**Biến môi trường** (`backend/.env.example`): `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_URL`, `VNPAY_RETURN_URL`. IPN URL khai trên cổng merchant VNPay (khi demo dùng tunnel, xem `README.md` mục "Demo VNPay thật").

### Giữ trụ — `/bookings`

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| POST | `/bookings` *(driver)* | `{ portId }` | `201` `Booking` |
| GET | `/bookings/me` | — | `Booking[]` của chính mình, 50 lượt mới nhất |
| PATCH | `/bookings/:id/cancel` *(người giữ / đối tác của trạm / admin)* | `{ reason? }` | `Booking` |

**Luật giữ** (lý do: `LUONG_NGHIEP_VU.md` mục 4): `NOT_FOUND` → `STATION_NOT_OPERATIONAL` → `PORT_UNAVAILABLE` (cổng không trống) → `BOOKING_CONFLICT` → `SESSION_ACTION_NOT_ALLOWED` (đang có phiên sạc) → `BOOKING_LIMIT_REACHED` → `INSUFFICIENT_BALANCE`.

Huỷ lượt đã kết thúc hoặc đã quá giờ → `BOOKING_CANCEL_NOT_ALLOWED`.

### Đã bỏ từ bản 20/12/2026

Đã xoá khỏi code. Giao dịch cũ trong bảng `payments` giữ làm lịch sử.

- `POST /bookings/:id/check-in`, `GET /stations/:id/bookings`, `GET /stations/:id/busy-slots`
- `POST /payments` (trả tiền phiên), `GET /payments/refunds`, `POST /payments/:id/mark-refunded`
- Error code `UNPAID_SESSION_EXISTS`, `CHECKIN_NOT_ALLOWED`, `INVALID_CHECKIN_CODE`, `PAYMENT_ALREADY_PROCESSED`

### Sự cố — `/incidents`

| Method | Path | Body/Query | `data` trả về |
|---|---|---|---|
| GET | `/incidents` *(owner/admin)* | `?status=open\|resolved` (mặc định `open`) — đối tác chỉ thấy trạm mình | `Incident[]` |
| PATCH | `/incidents/:id/resolve` *(đối tác của trạm/admin)* | `{ note }` | `Incident` |

### Trợ lý AI — `/assistant`

| Method | Path | Body | `data` trả về |
|---|---|---|---|
| POST | `/assistant/chat` *(driver)* | `{ message, history? }` — `message` 1–300 ký tự; `history` tối đa 6 lượt gần nhất `[{ role: "user" \| "assistant", text }]`, mỗi `text` tối đa 1.500 ký tự | `AssistantReply` |

Mỗi tài xế 10 câu/phút và 50 câu/ngày, quá thì `TOO_MANY_REQUESTS`. Backend coi `history` là dữ liệu không tin cậy. Frontend chỉ gọi API này khi bộ luật có sẵn không trả lời được (`LUONG_NGHIEP_VU.md` mục 13), và không đưa nội dung thẻ vào `history`.

**Biến môi trường** (`backend/.env.example`): `GEMINI_API_KEY` (để trống = tắt AI), `GEMINI_MODEL`. Key chỉ nằm ở backend.

### Báo cáo — `/reports` (admin: toàn hệ thống; đối tác: trạm của mình)

| Method | Path | `data` trả về |
|---|---|---|
| GET | `/reports/revenue?from=&to=` | `{ totalRevenue, totalSessions, idleFees, unbilledEnergyKwh, walletTopups, partnerShare, companyShare, byStation: [{ stationId, stationName, revenue, energyKwh, partnerShare, companyShare }] }` |
| GET | `/reports/usage?from=&to=` | `{ byHour: [{ hour, count }], byStation: [{ stationId, stationName, count }] }` |

`from`/`to` tuỳ chọn, nhận ISO 8601 hoặc `YYYY-MM-DD`. Dạng `YYYY-MM-DD` tính trọn ngày theo giờ Việt Nam: `from` từ 00:00, `to` tới hết 23:59:59 của ngày đó.

`totalRevenue` = tổng `cost` của phiên đã đóng, đã gồm VAT; không tính phiên `cancelled`. `unbilledEnergyKwh` = điện công ty chịu vì lỗi kết nối. `walletTopups` = tiền nạp ví qua VNPay, đối tác nhận `null`, **không phải doanh thu**. `partnerShare` = tổng (tiền điện của phiên × % chia chụp lúc bắt đầu), làm tròn từng phiên; `companyShare` = doanh thu − `partnerShare`, gồm toàn bộ phí chiếm chỗ. Đối tác và admin nhận cùng các field này.

Đối tác thấy các phiên mà mình là đối tác của trạm lúc phiên bắt đầu, kể cả khi trạm đã giao cho người khác; vì vậy response kèm `stationName`.

### Cấu hình — `/config`

| Method | Path | `data` trả về |
|---|---|---|
| GET | `/config` | public — `{ priceTiers: PriceTier[], priceBands: PriceBand[], minBalance, defaultAmountLimit, idleGraceMinutes, idleFeePerMin, idleFeeCap, holdMinutes }` |

Giá trị đang dùng ở backend (giá từ bảng `price_tiers`, còn lại ở `backend/src/config/rules.js`). Frontend hiện giá cho người dùng thì lấy ở đây, không ghi cứng. Giá của một phiên đã mở là `prices` chụp lúc bắt đầu.

`PriceBand` = `{ band, from, to, days }`, giờ Việt Nam dạng `HH:MM`, `days` theo thứ trong tuần với 0 là Chủ nhật. Chỉ liệt kê `offPeak` và `peak`; giờ còn lại là `normal`.

```json
{ "band": "peak", "from": "17:30", "to": "22:30", "days": [1, 2, 3, 4, 5, 6] }
```

---

## 5. Quy tắc thay đổi contract

- Field/endpoint nào đã chốt ở đây mà cần đổi tên, đổi kiểu, hoặc xoá → **báo nhóm trước**, sửa file này trước, rồi cả 3 người cùng sửa code theo.
- Thêm **field mới** (không đổi field cũ) không cần họp — chỉ cần thêm vào đây rồi báo nhóm 1 câu trong chat.
- Mọi route backend viết ra **phải** đúng response envelope ở mục 2 — xem `backend/src/routes/health.js` làm mẫu.
