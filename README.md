# SacDau — Hệ thống quản lý mạng lưới trạm sạc xe điện

Đồ án dùng chung 4 môn: IoT, Ngôn ngữ kịch bản, Web an toàn, GIS.

Tài xế quét QR trên trụ, cắm súng, bấm sạc; tiền trừ vào ví nạp qua VNPay sandbox. Backend Node.js gửi lệnh đóng/ngắt điện xuống ESP32 (Wokwi) qua MQTT 2 chiều, frontend React hiển thị real-time qua WebSocket. Trạm không cần người trực.

## Tài liệu

| File | Đọc khi nào |
|---|---|
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | **Đọc đầu tiên** — tiến độ từng mảng, việc còn lại, việc cần cả nhóm chốt |
| [`docs/QUY_TAC_LAM_VIEC_NHOM.md`](docs/QUY_TAC_LAM_VIEC_NHOM.md) | Trước khi code: ai sở hữu file nào, nhánh/PR, `.env`, đổi contract |
| [`AGENTS.md`](AGENTS.md) | Trước khi dùng AI agent (Codex, Claude Code, Gemini): tài liệu agent phải đọc, lấy code từ `main`, commit/PR không ghi công AI |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Quyết định đã chốt (ngày, lý do, ảnh hưởng) — dùng cho phần "lý do lựa chọn" trong báo cáo |
| [`docs/TECH_STACK.md`](docs/TECH_STACK.md) | Công nghệ + version đã chốt của từng tầng |
| [`docs/FEATURES.md`](docs/FEATURES.md) | Phạm vi tính năng theo vai trò, theo môn, và những gì đã cắt |
| [`docs/LUONG_NGHIEP_VU.md`](docs/LUONG_NGHIEP_VU.md) | Trước khi động vào phiên sạc / ví / giữ trụ / giá — luồng và các kịch bản xấu |
| [`docs/contracts.md`](docs/contracts.md) | Khi viết API, frontend hoặc firmware — field, endpoint, error code, MQTT, WebSocket |
| [`mosquitto/README.md`](mosquitto/README.md) | Tạo tài khoản MQTT, chạy mạch Wokwi nối vào broker |
| [`docs/PGADMIN.md`](docs/PGADMIN.md) | Xem/sửa DB bằng pgAdmin: thông tin kết nối (cổng 5433) và các lỗi đăng nhập hay gặp |
| [`gis/README.md`](gis/README.md) | Môn GIS: plugin QGIS chủ đề 35, bộ dữ liệu Bắc Ninh, trạm sạc OSM, cách cài và chạy |

## Cấu trúc thư mục

```
SacDau/
├── iot/            # ESP32 (Wokwi): sketch.ino, diagram.json, secrets.example.h
├── backend/        # Node.js + Express (JavaScript CommonJS), migration, test
├── frontend/       # React + Vite + Tailwind
├── gis/            # Plugin QGIS (môn HTTTKG), dữ liệu trạm sạc OSM
├── mosquitto/      # Cấu hình broker MQTT (xác thực + ACL theo trạm)
├── security/       # Báo cáo kiểm thử bảo mật
└── docs/           # Tài liệu dự án
```

## Chạy dự án trên máy mới

Cần: Node `24.19.0` (`.nvmrc`), Docker Desktop, Git.

```bash
# 0. Git hook của nhóm: chặn commit ghi công AI, nhắc khi nhánh chậm so với main (AGENTS.md)
git config core.hooksPath .githooks

# 1. Biến môi trường
cp .env.example .env                       # Postgres cho docker compose
cp backend/.env.example backend/.env       # điền JWT_SECRET, VNPAY_*, MQTT_PASSWORD

# 2. Broker MQTT cần file mật khẩu trước khi khởi động — làm theo mosquitto/README.md
#    (tài khoản sacdau_backend trùng MQTT_PASSWORD ở backend/.env, + tài khoản trạm ST01)

# 3. Postgres + Mosquitto
docker compose up -d

# 4. Backend
cd backend
npm ci
npm run migrate:up
npm run create-admin -- "Tên Admin" admin@example.com matkhau123
npm run seed:bac-ninh -- quanly.bacninh@sacdau.vn matkhau123   # 46 trạm OSM Bắc Ninh (BN001…BN046) gán cho owner này, dời ST01 về cổng ĐH Điện lực
npm run kb:load                            # nạp tài liệu cho trợ lý AI; cần GEMINI_API_KEY để có embedding, thiếu key thì trợ lý chỉ trả lời câu đơn giản
npm run dev                                # http://localhost:3000/health

# 5. Frontend (terminal khác)
cd frontend
cp .env.example .env                       # VITE_API_URL
npm ci
npm run dev                                # http://localhost:5173
```

Postgres chạy ở cổng host **`5433`** (không phải 5432).

**Test tự động** (DB riêng `sacdau_test`, mỗi lần chạy xoá sạch dữ liệu):

```bash
docker exec sacdau_postgres psql -U sacdau_user -d sacdau -c "CREATE DATABASE sacdau_test;"   # 1 lần
cd backend && npm run test:db:migrate && npm test
```

**Chạy thử toàn luồng** không cần mạch/frontend: khi `npm run dev` đang chạy, mở terminal thứ hai `cd backend && npm run fake-station -- --station ST01` rồi gõ `plug 1`, terminal thứ ba `ALLOW_DEV_SCRIPTS=1 npm run e2e:demo`. Script đi qua nạp ví (IPN giả) → bắt đầu sạc 2.000đ ở `ST01-1` → mạch tự ngắt → kiểm số dư, bằng tài khoản `e2e-driver@sacdau.test` / `matkhau123`. Cần có sẵn trạm `ST01` và tài khoản MQTT của nó (`mosquitto/README.md`). Dọn dữ liệu demo: `ALLOW_DEV_SCRIPTS=1 npm run demo:reset`.

**Demo VNPay thật:** VNPay không gọi được `localhost`, nên cần tunnel (vd `cloudflared tunnel --url http://localhost:3000`) rồi khai `https://<tunnel>/payments/vnpay-ipn` ở mục cấu hình IPN trên cổng merchant sandbox. Không có tunnel thì trả xong ví chưa được cộng ngay: server phải đợi giao dịch hết hạn (15 phút) rồi mới hỏi VNPay bằng `querydr`, và sandbox có lúc không trả lời được lệnh này.

**Demo mạch Wokwi:** xem `mosquitto/README.md` mục "Demo với Wokwi".
