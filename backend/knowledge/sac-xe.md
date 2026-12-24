# Sạc xe

Tài liệu cho trợ lý AI, viết theo docs/LUONG_NGHIEP_VU.md. Mỗi mục ## là một đoạn được tìm riêng nên phải tự đủ nghĩa. Không ghi số tiền ở đây.

## Cách bắt đầu sạc

Tới trụ, quét mã QR dán trên trụ bằng camera điện thoại. Trang sạc của đúng cổng đó mở ra, hiện công suất, giá và số dư ví. Cắm súng vào xe, chọn số tiền muốn sạc rồi bấm "Bắt đầu sạc". Trụ chỉ cấp điện khi hệ thống gửi lệnh, nên cắm súng mà chưa bấm thì chưa có điện. Chưa đăng nhập thì đăng nhập xong sẽ quay lại đúng trang của trụ.

## Không quét được mã QR

Mở mục "Sạc" trên web rồi nhập mã cổng in trên trụ, ví dụ ST01-1. Chỉ nhập mã trong web SạcĐâu đã đăng nhập, và chỉ nhập thẻ ngân hàng trên trang của VNPay. Thấy QR bị dán đè hoặc tên miền lạ thì đừng thanh toán.

## Điều kiện để bắt đầu sạc

Trạm đang hoạt động; cổng ghi "Đang trống" hoặc "Đã cắm súng", chưa có phiên nào chạy và không bị người khác giữ; tài xế không có phiên sạc nào khác chưa đóng, và ví đủ số dư tối thiểu. Mỗi tài khoản chỉ có 1 phiên sạc cùng lúc. Không đủ số dư thì trang sạc hiện nút nạp tiền.

## Chọn số tiền và tự ngắt khi đủ

Chọn số tiền muốn sạc trước khi bắt đầu. Hệ thống đổi số tiền ra số kWh theo giá lúc bắt đầu, trụ tự ngắt khi đủ. Không chọn thì dùng mức mặc định. Chọn quá số dư ví thì lấy theo số dư. Tiền chỉ bị trừ theo số điện thực tế đã sạc, không phải trừ hết số tiền đã chọn.

## Dừng sạc giữa chừng

Bấm "Dừng" trên trang sạc, hoặc rút súng. Tiền điện trừ theo số kWh đã sạc tới lúc dừng. Dừng bằng nút rồi thì vẫn phải rút súng để trả trụ cho người khác, để quá lâu sẽ bị tính phí chiếm chỗ.

## Phiên sạc tự huỷ khi chưa cắm súng

Bấm "Bắt đầu sạc" mà 2 phút không cắm súng thì phiên tự huỷ, không trừ tiền. Trụ không trả lời trong 10 giây hoặc từ chối lệnh thì phiên cũng huỷ và không trừ tiền, hãy thử lại hoặc đổi trụ khác. Phiên bị huỷ vẫn hiện trong Lịch sử kèm lý do.

## Xe đầy pin

Công suất gần bằng 0 liên tục 5 phút thì hệ thống coi là pin đã đầy, tự dừng sạc và báo trên trang sạc. Từ lúc dừng có 15 phút để rút súng trước khi bắt đầu tính phí chiếm chỗ.

## Thời gian sạc mất bao lâu

Ước tính bằng số kWh cần sạc chia cho công suất trụ. Số này chỉ là ước tính: xe có thể nhận ít hơn công suất của trụ, và khi gần đầy pin thì sạc chậm lại.

## Đóng trang hoặc tắt màn hình khi đang sạc

Điện thoại hết pin, mất mạng, tắt màn hình hay đóng trang thì xe vẫn sạc tiếp bình thường, trụ tự ngắt khi đủ mức đã chọn. Muốn dừng mà không mở được trang thì rút súng ra khỏi xe. Mở lại trang sạc sẽ thấy trạng thái mới nhất. Cảnh báo pin đầy và phí chiếm chỗ chỉ hiện khi đang mở trang, hệ thống không gửi email hay thông báo đẩy.
