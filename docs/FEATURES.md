# Phạm vi tính năng — SacDau

Phạm vi đã chốt. Không thêm tính năng giữa đường trừ khi cả nhóm đồng ý và sửa file này trước. Cách từng tính năng chạy (thứ tự bước, kịch bản xấu): `LUONG_NGHIEP_VU.md`. Field/endpoint: `contracts.md`. Làm tới đâu rồi: `ROADMAP.md`.

**Mô hình vận hành:** 1 công ty vận hành nhiều trạm, đặt ở mặt bằng có sẵn của đối tác (quán cà phê, bãi xe). Trạm không cần người trực: server điều khiển mạch qua MQTT 2 chiều, tài xế tự quét QR để sạc. Mọi khách hàng phải có tài khoản, tiền nạp ví qua VNPay.

---

## 1. Theo vai trò

**Mọi vai trò**
- Trang tài khoản: sửa họ tên, email; đổi mật khẩu (các máy khác bị đăng xuất)

**Tài xế** (`driver`, tự đăng ký)
- Tìm trạm trên bản đồ (public), lọc theo trạng thái / khoảng cách (đường chim bay) / công suất; thấy giá từng cổng
- Xem trạng thái từng cổng real-time
- Quét QR trên trụ (hoặc nhập mã cổng) → cắm súng → chọn số tiền → sạc
- Dừng sạc trên app; tự dừng khi đủ tiền hoặc pin đầy, app nói rõ vì sao dừng
- Theo dõi kWh và số tiền real-time, nhận cảnh báo pin đầy / phí chiếm chỗ (khi đang mở trang)
- Ví trả trước: nạp qua VNPay, xem lịch sử cộng trừ
- Giữ trụ miễn phí 30 phút
- Trợ lý hỏi đáp ở trang Tìm trạm và "Trang của tôi": câu đơn giản trả lời theo luật viết sẵn, câu phức tạp do AI (Gemini) trả lời dựa trên tài liệu của SacDau (RAG) và dữ liệu trạm, giá lấy từ API. AI chỉ đọc, không thao tác thay tài xế

**Đối tác mặt bằng** (`owner`, admin tạo — không tự đăng ký)
- Xem trạng thái, phiên sạc, sự cố, doanh thu của trạm mình
- Bật/tắt bảo trì cổng, dừng phiên từ xa, đóng sự cố
- Nhận cảnh báo: pin đầy chiếm cổng, cổng lỗi/mất kết nối
- Xem phần doanh thu được chia theo % tiền điện
- Không thu/chi tiền mặt

**Admin**
- Tạo tài khoản đối tác, khoá/mở tài khoản
- Tạo/sửa/ngừng hoạt động trạm, khai công suất từng cổng, gắn đối tác, đặt % chia, in QR
- Sửa bảng giá theo bậc công suất và 3 khung giờ; hệ thống từ chối giá làm lỗ tiền điện
- Đóng phiên thủ công khi thiết bị mất kết nối (có giới hạn kWh, ghi audit)
- Báo cáo tổng: doanh thu, tiền nạp ví, phí chiếm chỗ, điện thất thoát do lỗi kết nối, giờ cao điểm

**Hệ thống / IoT**
- MQTT 2 chiều (broker có xác thực + ACL theo trạm): mạch gửi trạng thái, nhận lệnh `start`/`stop` và trả lời
- Mạch đóng/ngắt relay từng cổng; tự ngắt khi đủ điện, quá nhiệt, hoặc mất kết nối quá 10 phút
- Phát hiện cổng mất kết nối (watchdog), lỗi `fault` → tự mở sự cố
- Cảnh báo sớm từ cảm biến: quá nhiệt (≥ 60°C), độ ẩm cao (≥ 85%), công suất sạc dao động liên tục → tự mở sự cố
- Phát hiện xe đầy pin (công suất ≈ 0) để tự dừng và tính phí chiếm chỗ

## 2. Theo môn học

| Môn | Kỹ thuật minh chứng |
|---|---|
| IoT | ESP32/Wokwi ↔ MQTT 2 chiều (user/password + ACL theo trạm, lệnh có mã chống chạy lặp và trả lời) ↔ backend; điều khiển relay; tự ngắt an toàn tại chỗ; mô phỏng fault, phát hiện offline bằng heartbeat |
| Ngôn ngữ kịch bản | REST API (Express), WebSocket real-time, state machine phiên sạc, job định kỳ (lệnh quá hạn, hết hạn giữ trụ, watchdog) |
| Web an toàn | JWT/RBAC/validate/rate-limit; case study SQL Injection (1 endpoint thử nghiệm cố ý lỗi, chứng minh bằng `sqlmap`, vá bằng tham số hoá); verify HMAC + so số tiền ở VNPay IPN; chống dò email qua thời gian phản hồi; chống IDOR theo `owner`; chống cộng ví 2 lần khi IPN lặp; sổ ví chỉ thêm, không sửa; chống race condition bằng unique index/exclusion constraint; ACL chặn trạm đọc/ghi lệnh của trạm khác; thu hồi quyền tức thì khi khoá tài khoản; WebSocket có xác thực; captcha Cloudflare Turnstile ở đăng nhập/đăng ký; chống prompt injection ở trợ lý AI (tool chỉ đọc, không gửi dữ liệu cá nhân, kiểm câu trả lời) |
| GIS | Buffer vùng phục vụ + tìm khoảng trống phủ sóng; nearest neighbor; đếm điểm trong vùng phục vụ |

Khi viết báo cáo, mỗi người lập 1 bảng "kỹ thuật đã làm → mục yêu cầu trong đề cương môn", trỏ đúng vào code/kết quả.

## 3. Đã cắt khỏi phạm vi

Ghi lại để không ai đề xuất lại giữa đường. Muốn thêm lại → họp nhóm, sửa file này trước.

- Marketplace (chủ trạm tự đăng ký trạm độc lập)
- Khách vãng lai không tài khoản; thanh toán tiền mặt tại trạm
- Môn Phân tích & trực quan hoá dữ liệu (K-Means, dự đoán nhu cầu, Power BI)
- Đặt chỗ theo khung giờ, cọc, check-in bằng mã, phiên trái phép (bản 18/11/2026) — thay bằng điều khiển từ xa và ví ngày 20/12/2026
- Rút tiền từ ví, chuyển tiền giữa các ví
- Cài đủ chuẩn OCPP, giao tiếp với xe (IEC 61851)
- Routing thật tới trạm (OSRM/pgRouting) — dùng đường chim bay
- Quên/đặt lại mật khẩu (phải gửi email: thêm thư viện, cấu hình SMTP)
- Web push, email thông báo (xe đầy pin, phí chiếm chỗ): cảnh báo chỉ đi qua WebSocket khi trang đang mở
- Đánh giá trạm, app mobile/PWA, gói VIP, gợi ý trạm theo tuyến đường
