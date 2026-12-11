# Nhật ký quyết định — SacDau

Chỉ Việt hoặc Phi thêm dòng (QUY_TAC mục 9). Mỗi quyết định đổi contract, luồng nghiệp vụ, thư viện, phân công hay luật nhóm thêm **một dòng trước khi merge**. Không xoá dòng cũ: quyết định thay thế thì ghi "thay dòng ngày …". Lý do ghi bằng chứng (đề bài, số liệu, ràng buộc), không ghi cảm tính. Dùng lại được cho phần "lý do lựa chọn" trong báo cáo các môn.

| Ngày | Quyết định | Lý do | Ảnh hưởng |
|---|---|---|---|
| 12/10/2026 | Giữ VNPay sandbox trong phạm vi; Postgres chạy cổng host `5433` | Thanh toán thật là phần chính của luồng nghiệp vụ; `5432` trùng PostgreSQL cài sẵn trên máy | `docker-compose.yml`, `README.md` |
| 27/10/2026 | Backend đổi TypeScript → JavaScript CommonJS | Yêu cầu môn Ngôn ngữ kịch bản | Toàn bộ `backend/` |
| 29/10/2026 | Một công ty nhiều trạm, admin phân công người quản lý; bỏ mô hình marketplace | Luồng check-in cần người quản lý trạm cụ thể | `FEATURES.md`, `contracts.md`, route stations |
| 18/11/2026 | Cọc khi đặt chỗ, check-in bằng mã, phiên trái phép, phí chiếm chỗ; chỉ thanh toán VNPay; broker MQTT bắt buộc đăng nhập + ACL theo trạm | Chốt luồng nghiệp vụ thực tế (`LUONG_NGHIEP_VU.md`) | Phase 5b, `mosquitto/`, firmware |
| 18/11/2026 | Bỏ môn Phân tích dữ liệu khỏi phạm vi đồ án | — (bổ sung lý do) | `FEATURES.md`, `ROADMAP.md` |
| 23/11/2026 | GIS chọn chủ đề 35 (dự phòng 21), chạy trên bộ dữ liệu Bắc Ninh của môn; trạm sạc SacDau là phần mở rộng | Môn HTTTKG chấm một plugin QGIS theo đề của giáo viên | `gis/`, `ROADMAP.md` mục GIS |
| 24/11/2026 | Chỉ Việt hoặc Phi quyết định lớn, duyệt và merge PR; Việt/Phi tự merge PR của mình; người khác cần Việt/Phi approve | Tránh dồn việc merge về một người; nhóm có thêm 3 thành viên chỉ làm GIS | `QUY_TAC` mục 9, `.github/members.txt`, `approval.yml`, `CODEOWNERS` |
| 24/11/2026 | 3 bạn chỉ làm GIS giữ quyền write, chặn bằng ruleset + CI (`scope-guard`, `files-guard`); nhánh `Duong`, `Phong`, `Tiep` | Dễ cho người mới hơn fork; CI chặn được thay đổi ngoài `gis/` trước khi vào `main` | `QUY_TAC` mục 10, `guard.yml`, `PHAN_CONG.md` |
| 24/11/2026 | Giao việc bằng GitHub Issues gắn nhãn môn; `ROADMAP.md` chỉ Việt/Phi cập nhật | Nhiều người cùng tick một file gây conflict | `ROADMAP.md`, mẫu issue/PR |
| 24/11/2026 | Không khai báo dùng AI, không để AI là đồng tác giả trên GitHub | Quyết định của nhóm | `AGENTS.md` mục 3, hook `commit-msg`, `no-ai-attribution.yml` |
| 08/12/2026 | Cài `leaflet` 1.9.4 + `react-leaflet` 5.0.0 (version cứng), bản đồ trạm trên `/stations` dùng `CircleMarker` | Demo NNKB cần trang "Bản đồ trạm" có bản đồ thật; react-leaflet 5 là bản hỗ trợ React 19 | `frontend/package.json`, `StationMap.jsx`, `TECH_STACK.md` |
| 09/12/2026 | Thêm 3 loại sự cố backend tự phát hiện: `overheat`, `high_humidity`, `power_unstable`; MQTT thêm field `humidity` (DHT22); `Incident` thêm `detail`, `stationName`, `portNumber` | Demo cần cảnh báo nhiệt độ/độ ẩm/công suất nhảy bằng cách chỉnh cảm biến và vặn biến trở trên mạch Wokwi | `contracts.md`, migration `condition-incidents`, `sessionEngine.js`, `iot/sketch.ino` |
| 10/12/2026 | Giữ trợ lý hỏi đáp cho tài xế (nhánh `feature/chatbot` của Phi) trên `/stations` và `/bookings`, thay dòng "chatbot" ở mục đã cắt của `FEATURES.md` | Đã demo được; trả lời bằng luật viết sẵn trong frontend, không gọi AI bên ngoài nên không thêm thư viện, không lộ dữ liệu, không tốn phí | `FEATURES.md`, `frontend/src/components/assistant/` |
| 11/12/2026 | Thêm `GET /stations/:id/busy-slots` cho tài xế xem khung giờ đã giữ (cần đăng nhập, không có người đặt) | Tài xế chỉ biết trùng giờ khi gửi đặt và nhận `BOOKING_CONFLICT`; `/stations/:id/bookings` lộ tên người đặt nên chỉ owner/admin dùng được | `contracts.md`, `routes/bookings.js`, form đặt chỗ |
| 11/12/2026 | Không làm quên mật khẩu, web push/email, lọc trạm theo công suất; ghi thành giới hạn | Hai việc đầu cần gửi email/service worker, phải thêm thư viện sát hạn nộp; DB không có công suất định mức, mọi cổng tối đa 22 kW | `FEATURES.md` mục 3, `LUONG_NGHIEP_VU.md` mục 12 |
