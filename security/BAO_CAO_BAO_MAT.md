# Báo cáo kiểm thử bảo mật SacDau (môn Web an toàn)

Ngày kiểm thử: 31/12/2026, trên máy local với dữ liệu giả. Phần HTTPS trên domain demo: `https/README.md`. Script sao lưu: `backup/`.

## Kết luận

| Kiểm thử | Kết quả |
|---|---|
| SQL Injection (`sqlmap`) | Bản ghép chuỗi bị khai thác, bản tham số hoá thì không |
| OWASP ZAP | API: không có cảnh báo High, Medium. Frontend: 2 Medium, chấp nhận (mục 2.3) |
| Semgrep | 0 phát hiện trên `backend/src` (73 file) |
| `npm audit` | Gói chạy thật: 0. Gói chỉ dùng lúc dev và test của backend: 21 |
| Rà cấu hình | **1 rủi ro, đã sửa**: backend từng nối Postgres bằng tài khoản Superuser (mục 3) |

Các công cụ không tìm thấy lỗi không có nghĩa là hệ thống hết lỗi. Giới hạn của từng công cụ ghi ở mục tương ứng.

## 1. Biện pháp đang có

| Mối nguy | Biện pháp | Code |
|---|---|---|
| Lộ mật khẩu | Băm `bcrypt` 10 vòng | `backend/src/routes/auth.js` |
| Đánh cắp token bằng XSS | Token nằm trong cookie `HttpOnly`, `SameSite=Strict`, `Secure` khi chạy HTTPS | `services/authCookies.js` |
| Giả token | JWT 15 phút và 7 ngày với 2 secret riêng, chỉ nhận `HS256` | `services/token.js` |
| Token cũ còn dùng được | Khoá tài khoản: đọc `is_active` ở mỗi request. Đổi mật khẩu: tăng `token_version` | `middleware/auth.js`, `routes/users.js` |
| Vượt quyền, IDOR | Kiểm vai trò và chủ sở hữu, đọc vai trò từ DB chứ không tin token | `middleware/auth.js` |
| SQL Injection | Dữ liệu người dùng đi qua `$1, $2` | `routes/`, `services/` |
| Lỡ lọt SQL Injection | Backend nối DB bằng `sacdau_app`: chỉ đọc/ghi dữ liệu, không đổi được bảng, không chạy được lệnh hệ điều hành | `db/appRole.js` |
| Mass assignment, dữ liệu sai | `zod` bỏ field lạ. Bảng giá có bộ kiểm riêng | `validation/schemas.js`, `services/pricing.js` |
| Dò mật khẩu | 10 lần / 15 phút cho đăng nhập và đổi mật khẩu. Vượt giới hạn thì nhắn cảnh báo qua Telegram (nếu có cấu hình bot) | `middleware/rateLimiter.js`, `services/securityAlert.js` |
| Dò email ở đăng nhập | Cùng thông báo, luôn chạy `bcrypt` kể cả khi email không tồn tại | `routes/auth.js` |
| Bot | Cloudflare Turnstile, không gọi được Cloudflare thì từ chối | `middleware/captcha.js` |
| CSRF | `SameSite=Strict` và kiểm `Origin` | `middleware/originCheck.js` |
| Trang lạ mở WebSocket bằng cookie | Kiểm `Origin` trước khi xác thực | `services/websocket.js` |
| Giả kết quả thanh toán | Kiểm chữ ký HMAC-SHA512 và so số tiền. Sai thì từ chối và nhắn cảnh báo qua Telegram | `services/vnpay.js`, `services/payments.js`, `routes/payments.js` |
| Cộng ví 2 lần | Unique index: mỗi giao dịch chỉ có 1 dòng cộng ví | migration `two-way-wallet` |
| Hai người giữ cùng cổng | Exclusion constraint trong PostgreSQL | migration `hold-and-partner-share` |
| Giả bản tin của trạm khác | Broker bắt đăng nhập, ACL theo mã trạm | `mosquitto/acl` |
| Prompt injection ở trợ lý AI | Tool chỉ đọc, che email và số điện thoại trước khi gửi, số dư không đưa cho AI | `services/assistant/` |
| Lộ chi tiết lỗi | Lỗi hệ thống chỉ trả một câu chung | `middleware/errorHandler.js` |

Đường dẫn không ghi đủ thì tính từ `backend/src/`.

## 2. Kết quả kiểm thử

### 2.1 SQL Injection

Lab ở `sqli-lab/` có hai endpoint cùng tìm trạm theo tên, chỉ khác cách đưa `name` vào câu SQL.

- `/vuln/stations` ghép chuỗi: `sqlmap` tìm ra 4 kiểu tấn công (boolean-based blind, time-based blind, stacked queries, UNION) và lấy được cả bảng `users` của lab.
- `/safe/stations` dùng `$1`: `sqlmap` với cùng mức thử không khai thác được.
- `/vuln` không trả chi tiết lỗi mà vẫn bị khai thác, nên giấu thông báo lỗi không phải là cách vá.

Log: `sqli-lab/sqlmap-output/`. `sqlmap` chỉ chạy trên lab; API thật được ZAP thử SQL Injection ở mục 2.3.

### 2.2 Mã nguồn và thư viện

- **Semgrep**: 104 luật (JavaScript, Node.js, lộ secret), 0 phát hiện. Chưa quét `frontend/`. Log: `semgrep/`.
- **npm audit**: frontend 0, gói chạy thật của backend 0. 21 cảnh báo còn lại (1 critical, 3 high, 17 moderate) đến từ `jest` và `node-pg-migrate`, không chạy khi phục vụ request. Muốn hết phải nâng `node-pg-migrate` lên bản 9 (đổi major), cần nhóm đồng ý. Chi tiết: `npm-audit/README.md`.

### 2.3 OWASP ZAP

Quét chủ động API bằng tài khoản tài xế và admin, quét thụ động frontend. Cách chạy, file kết quả và giới hạn: `zap-report/README.md`.

| Cảnh báo | Mức | Đánh giá |
|---|---|---|
| `/assistant/chat` trả `503` | Low | Đúng thiết kế: bài quét cố ý không cấu hình Gemini |
| CSP cho phép `style-src 'unsafe-inline'` | Medium | Chấp nhận: React và Leaflet đặt style trực tiếp trên phần tử. `script-src` không có `unsafe-inline` |
| Thiếu Subresource Integrity ở Google Fonts | Medium | Chấp nhận: Google trả CSS khác nhau theo trình duyệt nên không gắn mã băm cố định được. Tự lưu font trong `frontend/` thì hết cảnh báo |

Các mục Informational còn lại (mã 4xx khi bị từ chối, nhận ra trang đăng nhập, chữ trong file JS) không phải lỗi.

## 3. Rủi ro đã sửa: backend dùng tài khoản Superuser

`sacdau_user` do image Postgres tạo từ `POSTGRES_USER` nên có quyền Superuser, và trước 31/12/2026 backend chạy bằng tài khoản này.

**Hậu quả nếu để nguyên:** API hiện không có chỗ nào bị phát hiện SQL Injection. Nhưng nếu sau này lọt một chỗ, kẻ tấn công không chỉ đọc bảng mà còn chạy được lệnh hệ điều hành trong container Postgres (`COPY ... TO PROGRAM`) và sửa được mọi DB trên đó.

**Đã sửa:** backend dùng tài khoản riêng `sacdau_app`, tạo bằng `npm run db:app-role`.

| Việc | `sacdau_user` | `sacdau_app` |
|---|---|---|
| Đọc, thêm, sửa, xoá dữ liệu SacDau | Được | Được |
| Tạo, sửa, xoá bảng | Được | Bị từ chối |
| Chạy lệnh hệ điều hành, đọc file trên máy chủ DB | Được | Bị từ chối |
| Tạo tài khoản, sửa lịch sử migration | Được | Bị từ chối |

`sacdau_user` chỉ còn dùng cho migration, test và công cụ kiểm thử. Mật khẩu của nó nằm ở `.env` thư mục gốc, backend không đọc file đó. Các dòng "Bị từ chối" có test ở `backend/tests/appRole.test.js`.

**Còn lại:** lọt SQL Injection thì kẻ tấn công vẫn đọc và sửa được dữ liệu SacDau, vì backend cần các quyền đó để chạy.

## 4. Chưa làm

- Xác thực 2 lớp (MFA) cho tài khoản admin.
- Quét Semgrep cho `frontend/`.
- Thử thủ công bằng Burp Suite.
