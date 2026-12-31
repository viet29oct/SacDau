# Roadmap & tiến độ — SacDau

Tổng quan tiến độ của cả nhóm. **Chỉ Việt hoặc Phi cập nhật file này** (QUY_TAC mục 9); việc chi tiết giao và theo dõi bằng GitHub Issues (nhãn `mon:*`), người làm không tick ở đây. Xong 1 mốc lớn thì thêm 1 dòng vào "Mốc đã qua" ở cuối. Chi tiết kỹ thuật không ghi ở đây — trỏ sang `contracts.md` / `LUONG_NGHIEP_VU.md`.

Cập nhật: 2026-12-31.

## Tổng quan

| Mảng | Phụ trách | Trạng thái |
|---|---|---|
| Hạ tầng (Docker, Postgres/PostGIS, Mosquitto có xác thực) | Người 1 (Việt) | ✅ Xong |
| Backend API + luồng nghiệp vụ | Người 1 (Việt) | ✅ Luồng sạc 2 chiều, ví, giữ trụ, giá theo khung giờ và chia doanh thu theo % đã vào `main` (PR #68, #69, #70) |
| IoT (firmware ESP32/Wokwi) | Người 2 (Phi) | ✅ Nhận lệnh từ server, chạy thật qua Wokwi VS Code; đèn giữ trụ và luồng cắm súng, sạc, rút súng, trụ lỗi đã chạy thử trên Wokwi 23/12 với firmware đếm kWh bằng `double` — cần Người 2 xem lại |
| Frontend | chưa chốt | ✅ Có đủ trang cho tài xế, đối tác, admin |
| GIS | Người 3 (Huấn) + nhóm 6 HTTTKG | ✅ Đã nộp bài và vấn đáp xong |
| Kiểm thử bảo mật (Web an toàn) | Người 1 (Việt) | ✅ Đã quét và viết báo cáo (`security/BAO_CAO_BAO_MAT.md`); còn 1 rủi ro chờ nhóm chốt cách sửa |

## Cần cả nhóm chốt

- [ ] **Ai làm frontend** về sau: các trang của 3 vai trò đã có, cần người giữ và sửa tiếp.
- [ ] Người 2 xem lại `iot/sketch.ino` (đã được sửa để khớp luồng mới, xem mục IoT).
- [ ] Phi, Huấn lấy code mới về nhánh `Phi`, `Huan` (cả hai còn ở bản tháng 10): `git merge origin/main` theo `AGENTS.md` mục 2, rồi đọc lại `LUONG_NGHIEP_VU.md` + `contracts.md` (nhiều hành vi đã đổi).

---

## Backend — Người 1 (Việt)

Đã xong (chi tiết hành vi ở `LUONG_NGHIEP_VU.md`, endpoint ở `contracts.md`):

- [x] Khung Express, migration `node-pg-migrate`, `/health`
- [x] Auth: register (chỉ `driver`), login, refresh; RBAC 3 vai trò; chống IDOR; admin tạo `owner`, khoá/mở tài khoản (có hiệu lực ngay)
- [x] Bảo mật nền: helmet, CORS whitelist, rate-limit login, zod, pino + audit log, chống dò email
- [x] Trạm/cổng: CRUD admin, ngừng hoạt động (soft), phân công quản lý, bảo trì cổng, tìm trạm gần (PostGIS)
- [x] Giữ trụ 30 phút, miễn phí, không cần mã (thay đặt chỗ + cọc + check-in cũ)
- [x] Ví trả trước, giá theo công suất cổng và khung giờ (có chặn giá lỗ tiền điện), chia % tiền điện cho đối tác mặt bằng
- [x] Engine phiên sạc từ MQTT (`sessionEngine.js`): gửi lệnh start/stop/reserve/release, phí chiếm chỗ, chống điện năng vô lý, chốt phiên khi mạch khởi động lại hoặc mất tín hiệu
- [x] Job định kỳ: hết giờ giữ trụ, lệnh quá hạn, giao dịch nạp quá hạn, watchdog offline
- [x] Thanh toán VNPay sandbox: nạp ví, IPN so số tiền, IPN lặp không cộng 2 lần
- [x] Sự cố, báo cáo doanh thu/sử dụng theo phạm vi owner
- [x] WebSocket có xác thực (`port:update` công khai; `session:update`, `alert` theo quyền)
- [x] Mosquitto bắt buộc đăng nhập + ACL theo trạm
- [x] Script `create-admin`, `e2e:demo` (chạy thử toàn luồng; từ 21/12 đi theo luồng ví + fake-station)

Còn lại:

- [ ] Trợ lý AI (`LUONG_NGHIEP_VU.md` mục 13): đã chạy với Gemini thật ngày 24/12, còn thử trên Safari và điện thoại thật
- [ ] (Nên có) Đối soát `querydr` với VNPay khi IPN không tới: code và test xong, chưa thử được thật vì sandbox trả `99` cho mọi yêu cầu ngày 31/12/2026 (nghi lỗi phía VNPay)
- [ ] (Nên có) Swagger/OpenAPI (`swagger-ui-express`) cho báo cáo
- [ ] Demo VNPay thật qua tunnel (cách làm ở `README.md`)

## IoT — Người 2 (Phi)

`iot/sketch.ino`, mạch `iot/diagram.json`. Đã chạy thật mạch ↔ server: server gửi lệnh thì mới có điện, tự ngắt khi đủ số tiền; giữ nút 2 giây / quá nhiệt → `fault`, đóng phiên, mở sự cố; hết nóng → `idle`.

- [x] Đăng nhập broker bằng tài khoản trạm; bật/tắt TLS bằng `MQTT_USE_TLS` (TLS đang `setInsecure()`, đủ cho demo)
- [x] Cấu hình bí mật tách ra `iot/secrets.h` (gitignore), mẫu `iot/secrets.example.h`
- [x] Publish ngay khi đổi trạng thái + heartbeat 5 giây; giữ bản tin khi mất kết nối
- [x] Chống dội nút (30 ms); giữ `charging` khi pin đầy, chỉ gửi `idle` khi rút súng
- [x] `timestamp: null` khi chưa đồng bộ NTP; `energyKwh` chỉ tăng trong 1 phiên
- [x] Tự kết nối lại WiFi/MQTT không chặn vòng lặp
- [x] Đèn xanh dương báo trụ đang có người giữ (`reserve`/`release`)
- [ ] Người 2 xem lại và xác nhận
- [ ] (Tuỳ chọn) Biến trở thứ 2 để giả lập riêng từng cổng đầy pin
- [ ] (Tuỳ chọn) Chạy trên wokwi.com với broker cloud có TLS (EMQX Cloud Serverless) — chưa thử, xem `mosquitto/README.md`

## Frontend — chưa chốt người làm

Đã có: React + Vite, router theo vai trò, API client (tự refresh token), landing page, đăng nhập/đăng ký.

- [x] **Tài xế:** bản đồ trạm và cổng real-time, giữ trụ, trang sạc theo mã QR, ví + nạp VNPay, lịch sử phiên, trợ lý hỏi đáp
- [x] **Đối tác (quản lý trạm):** cổng, phiên, cảnh báo, sự cố, dừng phiên, bảo trì cổng, báo cáo phần được chia
- [x] **Admin:** tài khoản, trạm + phân công, công suất cổng, bảng giá, mức chia đối tác, in mã QR, báo cáo
- [ ] ESLint + Prettier (dùng chung config cho `frontend/` và `backend/`)

## GIS — Người 3 (Huấn) + nhóm 6 môn HTTTKG

✅ Đã nộp bài và vấn đáp xong tháng 12/2026. Sản phẩm là plugin QGIS xác định vùng phục vụ và số khách hàng dễ tiếp cận dịch vụ ngành điện (chủ đề 35), chạy trên bộ dữ liệu Bắc Ninh của môn. Trạm sạc SacDau là phần mở rộng. Dữ liệu, giải thuật, cách cài và chạy: [`gis/README.md`](../gis/README.md).

- [x] Plugin `gis/vung_phuc_vu/`: lọc đơn vị, bán kính, trường trọng số, tính vùng trống, tự áp style cho 4 lớp kết quả
- [x] 46 trạm sạc OSM trong Bắc Ninh cũ: phục vụ 420/665 làng ở bán kính 3 km
- [x] Nạp 46 trạm vào DB SacDau (`npm run seed:bac-ninh`), plugin đọc trạm thẳng từ PostGIS
- [x] Bản đồ web trên trang Tìm trạm, lớp vùng trống chỉ admin thấy

## Kiểm thử bảo mật — Người 1 (Việt, môn Web an toàn)

- [x] OWASP ZAP quét API và frontend → `security/zap-report/`
- [x] Case study SQL Injection: 1 endpoint thử nghiệm cố ý lỗi, chứng minh bằng `sqlmap`, vá bằng tham số hoá → `security/sqli-lab/`, tách khỏi API thật
- [x] Rà mã nguồn `backend/src` bằng Semgrep: 0 phát hiện → `security/semgrep/`
- [x] Cập nhật `npm audit` 31/12: gói chạy thật 0 cảnh báo, backend còn 21 ở gói dev (`security/npm-audit/README.md`)
- [x] Báo cáo tổng hợp lỗ hổng đã tìm + cách vá → `security/BAO_CAO_BAO_MAT.md`
- [ ] Tạo tài khoản Postgres ít quyền cho backend: `sacdau_user` đang là Superuser (báo cáo mục 3). Đổi `.env` của cả nhóm nên cần chốt trước

---

## Mốc đã qua

- 2026-10-12 — Khởi tạo repo, Docker (Postgres+PostGIS cổng `5433`, Mosquitto), migration đầu tiên, chốt contract và phạm vi tính năng (giữ VNPay sandbox).
- 2026-10-13 — Auth & RBAC (JWT, chống IDOR, test jest+supertest). Khung frontend React + Vite + Tailwind. Tạo nhánh `Viet`/`Phi`/`Huan`.
- 2026-10-14 — Landing page; route dashboard theo vai trò. Bảo mật nền: rate-limit, zod, pino + audit log, `npm audit`.
- 2026-10-27 — Backend đổi TypeScript → JavaScript CommonJS (yêu cầu môn Ngôn ngữ kịch bản).
- 2026-10-29 — Đổi mô hình: 1 công ty nhiều trạm, admin phân công quản lý (bỏ marketplace).
- 2026-10-30 — Route nghiệp vụ, MQTT subscriber, WebSocket, VNPay sandbox thật (sửa IPN sang GET). PR #8 vào `main`.
- 2026-11-18 — Phase 5b "luồng nghiệp vụ thực tế": cọc khi đặt, check-in bằng mã, phiên trái phép, phí chiếm chỗ, chỉ VNPay, broker có xác thực + ACL. Bỏ môn Phân tích dữ liệu. Thêm `LUONG_NGHIEP_VU.md`.
- 2026-11-19 — Firmware ESP32 khớp luồng mới, chạy thật với server qua Wokwi VS Code (`host.wokwi.internal`). Gọn lại tài liệu nhóm (gộp `ROADMAP_GIS.md` vào file này).
- 2026-11-23 — GIS: chọn chủ đề 35 môn HTTTKG (plugin vùng phục vụ, dùng bộ dữ liệu Bắc Ninh của môn), bỏ hướng tự chọn khu vực. Lấy 46 trạm sạc OSM trong Bắc Ninh cũ. Dựng khung Processing Plugin.
- 2026-12-22 — Luồng sạc 2 chiều (PR #68, #69): server ra lệnh cho mạch, ví trả trước, giá theo công suất, sạc bằng QR. Đã lên domain demo.
- 2026-12-22 — Giữ trụ 30 phút và chia doanh thu đối tác; bỏ hẳn cọc, check-in, trả tiền theo phiên và hoàn tiền tay. Vào `main` ngày 23/12 (PR #70).
- 2026-12-23 — Giá bán theo 3 khung giờ, chia đối tác theo %, giới hạn 90 phút giữ trụ không sạc trong 24 giờ. Cùng PR #70.
