# SacDau: hệ thống quản lý mạng lưới trạm sạc xe điện

[![ci](https://github.com/viet29oct/SacDau/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/viet29oct/SacDau/actions/workflows/ci.yml)

Tài xế quét QR trên trụ, cắm súng, chọn số tiền rồi sạc. Server ra lệnh cho trụ đóng điện qua MQTT, theo dõi kWh theo thời gian thực, tự ngắt khi đủ tiền và trừ vào ví. Trạm không cần người trực.

Đồ án nhóm 3 người, dùng chung cho 4 môn: IoT, Ngôn ngữ kịch bản, Web an toàn, GIS. Phần cứng là ESP32 mô phỏng trên Wokwi, thanh toán chạy trên VNPay sandbox.

> **In English:** SacDau is an EV charging network management system built as a university team project. Drivers scan a QR code, pay from a prepaid wallet and watch the session live; the Node.js backend controls ESP32 chargers (simulated in Wokwi) over two-way MQTT. Stack: Express, PostgreSQL/PostGIS, React, Mosquitto, and a QGIS plugin for service-area analysis. Documentation is in Vietnamese.

## Giao diện

| Bản đồ trạm, trạng thái cổng real-time | Đang sạc |
|---|---|
| ![Bản đồ trạm sạc](docs/images/ban-do-tram.jpg) | ![Trang đang sạc](docs/images/dang-sac.jpg) |
| **Đối tác quản lý trạm** | **Báo cáo của admin** |
| ![Trang quản lý trạm](docs/images/quan-ly-tram.jpg) | ![Trang báo cáo](docs/images/bao-cao.jpg) |

Số liệu trong ảnh là dữ liệu mẫu.

## Tính năng chính

- **Tài xế:** tìm trạm trên bản đồ với trạng thái cổng real-time, giữ trụ 30 phút, sạc bằng QR, nạp ví qua VNPay, hỏi trợ lý AI.
- **Đối tác mặt bằng:** theo dõi cổng, phiên sạc và sự cố của trạm mình, bật bảo trì, xem doanh thu được chia.
- **Admin:** quản lý trạm và tài khoản, đặt giá theo công suất và khung giờ, xem báo cáo.

Phạm vi đầy đủ và những gì đã cắt: [`docs/FEATURES.md`](docs/FEATURES.md).

## Kiến trúc

```mermaid
flowchart LR
    ESP["ESP32 (Wokwi)<br/>relay, cảm biến"] <-->|"MQTT: status, cmd, ack"| MQ["Mosquitto<br/>đăng nhập + ACL theo trạm"]
    MQ <--> API["Backend<br/>Node.js + Express"]
    API <-->|"REST + WebSocket"| WEB["Frontend<br/>React + Vite"]
    API <--> DB[("PostgreSQL<br/>+ PostGIS")]
    API <-->|"nạp ví, IPN"| VNP["VNPay sandbox"]
    API -->|"câu hỏi phức tạp"| GEM["Gemini API"]
    QGIS["Plugin QGIS<br/>vùng phục vụ"] -->|"đọc trạm"| DB
```

| Tầng | Công nghệ |
|---|---|
| Thiết bị | ESP32, C++ (Arduino, PlatformIO), Wokwi |
| Backend | Node.js 24, Express, `pg`, `mqtt`, `ws`, `zod`, Jest |
| Dữ liệu | PostgreSQL 16 + PostGIS |
| Frontend | React 19, Vite, Tailwind 4, Leaflet |
| GIS | PyQGIS (QGIS 3.44 LTR) |
| Hạ tầng | Docker Compose, GitHub Actions, nginx + Cloudflare Tunnel cho bản demo HTTPS |

## Vài bài toán đã giải quyết

- **Điều khiển trụ khi mạng chập chờn:** mỗi lệnh có mã riêng nên mạch nhận trùng không chạy lại. Mất ack thì server dựa vào bản tin trạng thái. Mất kết nối quá 10 phút thì mạch tự ngắt điện. Xem [`sessionEngine.js`](backend/src/services/sessionEngine.js), [`contracts.md`](docs/contracts.md).
- **Không cộng ví 2 lần:** VNPay có thể gửi lại IPN. Server kiểm chữ ký HMAC, so số tiền, và DB có unique index để mỗi giao dịch chỉ sinh một dòng cộng ví.
- **Không cho hai người giữ cùng một cổng:** chặn bằng exclusion constraint trong PostgreSQL, nên hai request đến cùng lúc vẫn an toàn.
- **Giá theo khung giờ:** mỗi kWh tính theo giá lúc điện chạy vào xe, phiên đi qua hai khung giờ vẫn tính đúng. Hệ thống từ chối bảng giá thấp hơn giá sàn.
- **Trợ lý AI có giới hạn:** câu đơn giản trả lời bằng luật viết sẵn, câu phức tạp dùng Gemini với RAG. AI chỉ có quyền đọc, email và số điện thoại được che trước khi gửi đi.

## Kiểm thử và bảo mật

- Backend test bằng Jest và Supertest trên PostgreSQL thật. CI chạy test, build frontend và kiểm cú pháp plugin mỗi lần push.
- Đã quét bằng OWASP ZAP, Semgrep và `npm audit`; có lab SQL Injection tách riêng khỏi API. Kết quả và các rủi ro còn lại: [`security/BAO_CAO_BAO_MAT.md`](security/BAO_CAO_BAO_MAT.md).

## Thành viên

- Việt ([@viet29oct](https://github.com/viet29oct))
- Phi ([@BoBeefsteakk](https://github.com/BoBeefsteakk))
- Huấn ([@minhhuan15082k5-sudo](https://github.com/minhhuan15082k5-sudo))

Plugin QGIS làm cùng ba bạn khác trong nhóm môn GIS.

Nhóm có dùng AI hỗ trợ ở các bước trong sprint, nhưng AI không thay thế hoàn toàn phần việc của nhóm.

## Nguồn hình ảnh và dữ liệu

- Hình 3D và phong cách giao diện: lấy từ Dribbble.
- Bản đồ và vị trí trạm sạc: © OpenStreetMap contributors, giấy phép ODbL.

## Cấu trúc thư mục

```
SacDau/
├── iot/            # Firmware ESP32, mạch Wokwi, vỏ hộp in 3D
├── backend/        # Node.js + Express, migration, test
├── frontend/       # React + Vite + Tailwind
├── gis/            # Plugin QGIS, dữ liệu trạm sạc OSM
├── mosquitto/      # Cấu hình broker MQTT
├── security/       # Báo cáo kiểm thử bảo mật, HTTPS, sao lưu
└── docs/           # Tài liệu dự án
```

## Chạy dự án trên máy mới

Cần: Node `24.19.0` (`.nvmrc`), Docker Desktop, Git.

```bash
# 0. Git hook của nhóm (chỉ cần khi đóng góp code)
git config core.hooksPath .githooks

# 1. Biến môi trường
cp .env.example .env                       # Postgres cho docker compose, migration
cp backend/.env.example backend/.env       # điền mật khẩu sacdau_app trong DATABASE_URL, JWT_SECRET, VNPAY_*, MQTT_PASSWORD

# 2. Broker MQTT cần file mật khẩu trước khi khởi động: làm theo mosquitto/README.md
#    (tài khoản sacdau_backend trùng MQTT_PASSWORD ở backend/.env, + tài khoản trạm ST01)

# 3. Postgres + Mosquitto
docker compose up -d

# 4. Backend
cd backend
npm ci
npm run migrate:up
npm run db:app-role                        # tạo tài khoản Postgres ít quyền cho backend
npm run create-admin -- "Tên Admin" admin@example.com matkhau123
npm run seed:bac-ninh -- quanly.bacninh@sacdau.vn matkhau123   # 46 trạm OSM Bắc Ninh gán cho owner này
npm run kb:load                            # tài liệu cho trợ lý AI; thiếu GEMINI_API_KEY thì trợ lý chỉ trả lời câu đơn giản
npm run dev                                # http://localhost:3000/health

# 5. Frontend (terminal khác)
cd frontend
cp .env.example .env                       # VITE_API_URL
npm ci
npm run dev                                # http://localhost:5173
```

Postgres chạy ở cổng host **`5433`** (không phải 5432).

### Máy đã cài từ trước 31/12/2026

Backend không dùng `sacdau_user` (Superuser) nữa. Sửa một lần:

1. `.env` ở thư mục gốc: thêm `MIGRATE_DATABASE_URL`, `TEST_DATABASE_URL` như trong `.env.example`.
2. `backend/.env`: đổi `DATABASE_URL` sang tài khoản `sacdau_app` với mật khẩu tự đặt, xoá `TEST_DATABASE_URL`.
3. Trong `backend/`: `npm run db:app-role`, rồi khởi động lại backend.

### Test tự động

DB riêng `sacdau_test`, mỗi lần chạy xoá sạch dữ liệu:

```bash
docker exec sacdau_postgres psql -U sacdau_user -d sacdau -c "CREATE DATABASE sacdau_test;"   # 1 lần
cd backend && npm run test:db:migrate && npm test
```

### Chạy thử toàn luồng

Không cần mạch hay frontend, nhưng cần có trạm `ST01` và tài khoản MQTT của nó ([`mosquitto/README.md`](mosquitto/README.md)). Mỗi khối chạy ở một terminal, trong `backend/`:

```bash
npm run dev
```

```bash
npm run fake-station -- --station ST01     # rồi gõ: plug 1
```

```bash
ALLOW_DEV_SCRIPTS=1 npm run e2e:demo
```

Script nạp ví (IPN giả), sạc 2.000đ ở `ST01-1`, chờ mạch tự ngắt rồi kiểm số dư. Tài khoản dùng để thử: `e2e-driver@sacdau.test` / `matkhau123`. Dọn dữ liệu: `ALLOW_DEV_SCRIPTS=1 npm run demo:reset`.

### Demo VNPay thật

VNPay không gọi được `localhost`, nên cần tunnel (vd `cloudflared tunnel --url http://localhost:3000`) rồi khai `https://<tunnel>/payments/vnpay-ipn` ở mục cấu hình IPN trên cổng merchant sandbox. Không có tunnel thì ví chưa được cộng ngay: server đợi giao dịch hết hạn (15 phút) rồi mới hỏi VNPay bằng `querydr`, và sandbox có lúc không trả lời được lệnh này. Thẻ test: [`docs/VNPAY_TEST.md`](docs/VNPAY_TEST.md).

### Demo mạch Wokwi

Xem [`mosquitto/README.md`](mosquitto/README.md) mục "Demo với Wokwi".

## Tài liệu

| File | Nội dung |
|---|---|
| [`docs/LUONG_NGHIEP_VU.md`](docs/LUONG_NGHIEP_VU.md) | Luồng phiên sạc, ví, giữ trụ, giá và các kịch bản xấu |
| [`docs/contracts.md`](docs/contracts.md) | API, payload MQTT/WebSocket, error code |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Quyết định đã chốt và lý do |
| [`docs/TECH_STACK.md`](docs/TECH_STACK.md) | Công nghệ và version từng tầng |
| [`docs/FEATURES.md`](docs/FEATURES.md) | Phạm vi tính năng theo vai trò, theo môn |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Tiến độ, việc còn lại |
| [`gis/README.md`](gis/README.md) | Plugin QGIS: dữ liệu, giải thuật, cách chạy |
| [`mosquitto/README.md`](mosquitto/README.md) | Tài khoản MQTT, chạy mạch Wokwi |
| [`security/https/README.md`](security/https/README.md) | HTTPS với nginx, Let's Encrypt, Cloudflare Tunnel |
| [`docs/PGADMIN.md`](docs/PGADMIN.md) | Xem DB bằng pgAdmin |
| [`docs/QUY_TAC_LAM_VIEC_NHOM.md`](docs/QUY_TAC_LAM_VIEC_NHOM.md) | Phân công, nhánh/PR, style code |
| [`AGENTS.md`](AGENTS.md) | Luật cho AI agent làm việc trong repo |
