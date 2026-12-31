# Tech stack — SacDau

Công nghệ và version đã chốt cho từng tầng. Đổi/thêm công nghệ lõi → báo nhóm trước, sửa file này rồi mới sửa code.

Cột **Trạng thái**: ✅ đang dùng trong code · 🕓 đã chọn, chưa cài.

---

## 1. Version chốt (bắt buộc giống nhau trên mọi máy)

| Thành phần | Version | Khai báo ở | Ghi chú |
|---|---|---|---|
| Node.js | `24.19.0` | `.nvmrc` | Chạy `nvm use` trước khi code |
| Package npm | số cứng, không `^`/`~` | `package.json` + `package-lock.json` (commit cả 2) | Cài bằng `npm ci`; không `--force`, không xoá lock file |
| PostgreSQL + PostGIS | `postgis/postgis:16-3.4` | `docker-compose.yml` | Không dùng `latest`. Cổng host **`5433`** |
| Mosquitto | `eclipse-mosquitto:2.0.18` | `docker-compose.yml` | |
| Python | `3.14.x` | `frontend/scripts/mascot/requirements.txt` (version cố định) | `venv` riêng; PyQGIS chạy bằng Python đi kèm QGIS |
| QGIS | **3.44 LTR** | — | Không dùng 4.x: QuickOSM lỗi access violation trên 4.2.2 |

## 2. Tổng quan theo tầng

| Tầng | Công nghệ | Môn |
|---|---|---|
| Thiết bị | ESP32 mô phỏng trên Wokwi, C++ (Arduino framework, build bằng PlatformIO) | IoT |
| Truyền thông | MQTT, broker Mosquitto có xác thực + ACL | IoT |
| Backend | Node.js + Express, **JavaScript CommonJS** (không TypeScript, không bước build) | Ngôn ngữ kịch bản |
| Bảo mật | JWT, bcrypt, helmet, zod, rate-limit, audit log | Web an toàn |
| CSDL | PostgreSQL + PostGIS | Dùng chung |
| Frontend | React + Vite + Tailwind, Leaflet | Web an toàn, GIS |
| GIS desktop | QGIS + PyQGIS | GIS |

---

## 3. Chi tiết

### 3.1 IoT

| Thành phần | Công nghệ | Trạng thái |
|---|---|---|
| Mạch | ESP32 trên Wokwi (`iot/diagram.json`): 2 cổng, mỗi cổng 1 nút bấm (cắm/rút súng) + 3 LED trạng thái; biến trở = công suất; DHT22 = nhiệt độ | ✅ |
| Thư viện | `PubSubClient`, `ArduinoJson`, `DHT sensor library` | ✅ |
| Chạy giả lập | Wokwi cho VS Code (nối broker trên máy qua `host.wokwi.internal`) hoặc wokwi.com (cần broker cloud có TLS) | ✅ |
| Cấu hình bí mật | `iot/secrets.h` (gitignore), mẫu `iot/secrets.example.h` | ✅ |
| Kiểm tra bản tin | MQTT Explorer / MQTTX, hoặc `mosquitto_pub`/`mosquitto_sub` trong container | ✅ |

Topic, payload, ý nghĩa trạng thái: `contracts.md` mục 1. **Không** dùng broker công cộng không mật khẩu (ai cũng giả được bản tin).

### 3.2 Backend

| Thành phần | Công nghệ | Trạng thái |
|---|---|---|
| Framework | `express` | ✅ |
| CSDL | `pg` (truy vấn tham số hoá), migration bằng `node-pg-migrate` (`backend/migrations/*.js`) | ✅ |
| MQTT client | `mqtt` (subscribe `stations/+/status`, `stations/+/ack`; gửi `stations/{mã}/cmd`) | ✅ |
| Real-time | `ws` — WebSocket `/ws`, event ở `contracts.md` mục 1b | ✅ |
| Validate | `zod` (`src/validation/`) | ✅ |
| Log | `pino` + `pino-http`; `src/services/audit.js` ghi thao tác nhạy cảm vào `audit_logs` | ✅ |
| Biến môi trường | `dotenv` | ✅ |
| Hằng số nghiệp vụ | `src/config/rules.js` (mức ví, phí chiếm chỗ, giữ trụ, mức chia đối tác, các mốc thời gian) | ✅ |
| Trợ lý AI | Gemini API gọi REST bằng `fetch` có sẵn, không thêm gói npm: `gemini-3.5-flash-lite` (Interactions API, `store: false`) và `gemini-embedding-2` (768 chiều). Vector lưu ở `kb_chunks`, tính độ giống trong Node nên không cần pgvector | ✅ |
| Job định kỳ | `src/services/scheduler.js` (lệnh quá hạn, hết giờ giữ trụ, phiên mất tín hiệu, nạp ví hết hạn, watchdog offline) | ✅ |
| Test | `jest` + `supertest` trên DB thật `sacdau_test` | ✅ |
| Tài liệu API | `swagger-ui-express` + OpenAPI | 🕓 |

Bảng đã migrate: `users`, `stations` (cột `geom`), `ports`, `bookings`, `charging_sessions`, `telemetry`, `audit_logs`, `payments`, `incidents`, `price_tiers`, `wallet_transactions`, `device_commands`, `kb_chunks`. Extension `postgis` + `btree_gist` (exclusion constraint chống 2 người giữ cùng cổng).

### 3.3 Thanh toán

| Thành phần | Công nghệ | Trạng thái |
|---|---|---|
| Cổng | VNPay **sandbox** (`VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` tự đăng ký tại `sandbox.vnpayment.vn`) | ✅ |
| Ký/verify | `crypto` built-in, HMAC-SHA512 (`src/services/vnpay.js`, không dùng SDK) | ✅ |
| Luồng | Chỉ để nạp ví; IPN cộng tiền, `querydr` bù khi IPN không tới | ✅ |
| Đối soát `querydr` | `src/services/topupReconcile.js`, gọi bằng `fetch` có sẵn. Sandbox trả lỗi `99` cho mọi yêu cầu ngày 31/12/2026, chưa chạy được với câu trả lời thật | ✅ |

### 3.4 Bảo mật (môn Web an toàn)

| Mục tiêu | Kỹ thuật | Trạng thái |
|---|---|---|
| Mật khẩu | `bcryptjs` (thuần JS, không cần build native trên Windows) | ✅ |
| Xác thực | JWT access 15 phút + refresh 7 ngày, 2 secret riêng | ✅ |
| Phân quyền | RBAC `driver`/`owner`/`admin`, chống IDOR theo `owner` được phân công; đọc lại `role`/`is_active` từ DB mỗi request | ✅ |
| SQL Injection | Tham số hoá `$1, $2`, không nối chuỗi | ✅ |
| Header, CORS | `helmet`, `cors` whitelist `FRONTEND_URL` | ✅ |
| Brute force | `express-rate-limit` cho `/auth/login`, `/auth/register` | ✅ |
| Bot đăng nhập/đăng ký | Cloudflare Turnstile (script tải từ `challenges.cloudflare.com`, backend kiểm qua `siteverify` bằng `fetch` có sẵn, không thêm gói npm) | ✅ |
| Dò email | Thời gian phản hồi ổn định ở `/auth/login` khi email không tồn tại | ✅ |
| MQTT | Broker bắt buộc đăng nhập, ACL theo trạm | ✅ |
| HTTPS local | mkcert | 🕓 |

**Công cụ kiểm thử** (Phase 6, phục vụ báo cáo): OWASP ZAP (quét black-box), sqlmap (chứng minh đã vá SQLi), Burp Suite Community (sửa request tay), `npm audit` (đã chạy, kết quả ở `security/npm-audit/`), ESLint `eslint-plugin-security` hoặc Semgrep (white-box).

### 3.5 Frontend

| Thành phần | Công nghệ | Trạng thái |
|---|---|---|
| Khung | React 19 + Vite 8 (JavaScript) + `react-router-dom` | ✅ |
| Giao diện | Tailwind CSS v4 (`@tailwindcss/vite`, màu brand khai báo bằng `@theme` trong `src/index.css`), component tự viết | ✅ |
| Gọi API | `fetch` qua `src/api/client.js` (envelope chuẩn, tự refresh token) | ✅ |
| Bản đồ | `leaflet` 1.9.4 + `react-leaflet` 5.0.0, tile OpenStreetMap | ✅ |
| Biểu đồ | Chart.js | 🕓 |

### 3.6 GIS

| Thành phần | Công nghệ |
|---|---|
| Phần mềm | QGIS 3.44 LTR, kết nối trực tiếp PostGIS |
| Lập trình | PyQGIS: Processing Plugin `gis/vung_phuc_vu/` (chủ đề 35 môn HTTTKG) |
| Dữ liệu nền | Bộ dữ liệu Bắc Ninh của môn (EPSG:32648, để ở `gis/data/raw/BacNinh/`, không commit). Trạm sạc lấy từ OpenStreetMap: `gis/data/stations_osm.geojson` |
| Định dạng trao đổi | GeoJSON, Shapefile |
| Hệ toạ độ | Lưu WGS84 (EPSG:4326); đo khoảng cách/buffer bằng UTM 48N (EPSG:32648) — phải nêu trong báo cáo |
| Phép phân tích | Buffer vùng phục vụ, đếm khách hàng trong vùng, vùng trống trong khu vực nghiên cứu (`gis/README.md`) |

API dùng `geography` của PostGIS để tính khoảng cách ra mét (`ST_DWithin`, toán tử `<->`), không tự reproject trong query.

### 3.7 Công cụ chung

Git + GitHub, Docker Compose, Postman/Thunder Client, VS Code, draw.io (sơ đồ UML/ERD cho báo cáo).

---

## 4. Lưu ý về dữ liệu

- Dữ liệu phiên sạc/đặt chỗ là **dữ liệu sinh giả có kiểm soát** — báo cáo phải ghi rõ nguồn và cách sinh.
- Dữ liệu nền (lưới điện, ranh giới, dân cư, đường) là bộ dữ liệu Bắc Ninh do giáo viên môn HTTTKG cung cấp.
- Trạm sạc: 46 điểm `amenity=charging_station` thật từ OpenStreetMap trong Bắc Ninh cũ (© OpenStreetMap contributors, ODbL). Số cổng là giá trị gán thêm vì OSM không có. Chi tiết ở `gis/README.md`.
