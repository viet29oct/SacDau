# Luồng nghiệp vụ — SacDau

File này là **đặc tả luồng nghiệp vụ đã chốt**: ai làm gì, theo thứ tự nào, hệ thống chặn những kịch bản xấu nào và bằng cách nào. Field/endpoint/error code chính xác nằm ở `docs/contracts.md`; phạm vi tính năng ở `docs/FEATURES.md`. Muốn đổi luồng nào ở đây → báo nhóm, sửa file này trước rồi mới sửa code.

Bản này thay luồng cọc + check-in bằng mã (18/11/2026), lý do ở `DECISIONS.md` ngày 20/12/2026.

---

## 0. Bối cảnh: mạch 2 chiều thay người trực trạm

Bản cũ, mạch chỉ gửi dữ liệu lên. Server không khoá hay ngắt được cổng nên phải có người trực nhập mã, thu cọc trước, xử lý phiên trái phép, đòi nợ và hoàn tiền tay. Bản này server gửi lệnh xuống, mạch đóng/ngắt relay và trả lời.

| Trước đây phải bù bằng | Bây giờ |
|---|---|
| Quản lý chỉ cho người đã check-in cắm súng | Cắm súng không có điện cho tới khi server gửi lệnh `start` |
| Cọc trước, phần còn lại thành nợ | Ví trả trước; mạch tự ngắt khi đủ số tiền |
| Dừng sạc phải rút súng hoặc gọi quản lý | Bấm Dừng trên app |
| Quản lý đóng phiên tay khi mất mạng | Có mạng lại thì tự đối chiếu theo `sessionId`; quá 30 phút server tự chốt |
| Trạm phải có người trực 6h–22h | Không cần người trực, phục vụ cả ngày |

Trạm không cần người trực nên đặt được ở mặt bằng có sẵn (quán cà phê, bãi xe). Chủ mặt bằng hưởng phần trăm tiền điện bán được, thay cho tiền thuê cố định.

## 1. Nguyên tắc

| Nguồn sự thật | Quyết định |
|---|---|
| **Thiết bị** | Trạng thái vật lý cổng, điện năng, công suất, nhiệt độ. Tự ngắt tại chỗ khi quá nhiệt, đủ điện, hoặc mất kết nối quá 10 phút |
| **Server** | Ai được sạc, giá, giới hạn điện năng của phiên, ví, phí chiếm chỗ |
| **Đối tác mặt bằng** (`owner`) | Theo dõi trạm của mình, bật/tắt bảo trì, dừng phiên khi cần. Không thu/chi tiền |

Ba quy tắc vàng:

1. **Không có lệnh của server thì không có điện.** Mọi phiên đều có chủ ngay từ lúc tạo.
2. **Không bao giờ trừ quá số điện server đã nhận được số đo.** Phần chưa rõ do lỗi kết nối thì công ty chịu.
3. **Phiên đã chốt tiền thì không đổi nữa.**

Mọi khách hàng **bắt buộc có tài khoản** — không có khách vãng lai.

## 2. Tài khoản & vai trò

- **Tài xế** (`driver`) tự đăng ký trên web.
- **Đối tác mặt bằng** (`owner`) **không tự đăng ký** — admin tạo bằng `POST /users`. Code vẫn dùng tên role `owner`.
- **Admin** tạo bằng script `npm run create-admin` (không qua API).
- Admin khoá/mở tài khoản (`PATCH /users/:id/status`). Mỗi request có token, backend đọc lại `is_active` và `role` từ DB → khoá hoặc đổi quyền có hiệu lực ngay. Đăng nhập tài khoản đã khoá (đúng mật khẩu) → `403 ACCOUNT_DISABLED`.
- Mọi vai trò tự sửa họ tên, email và đổi mật khẩu ở trang `/tai-khoan`. Đổi mật khẩu phải nhập đúng mật khẩu hiện tại; đổi xong thì các máy khác bị đăng xuất, máy vừa đổi vẫn dùng tiếp.
- Không khoá được đối tác đang gắn với trạm (`409 OWNER_HAS_STATIONS`) — phải chuyển trạm trước.

## 3. Trạm, cổng và giá

- Admin tạo trạm (`code` khớp mã trong mạch, số cổng khớp mạch), khai **công suất từng cổng**, gắn đối tác nếu có. Trạm chưa có đối tác vẫn hoạt động: đó là trạm công ty tự vận hành.
- Mỗi cổng có mã `<mã trạm>-<số cổng>` (vd `ST01-1`), in thành QR dán trên trụ, trỏ tới trang `/sac/ST01-1`.
- Ngừng hoạt động trạm (không xoá cứng) bị từ chối nếu còn phiên đang mở hoặc lượt giữ trụ (`409 STATION_IN_USE`).
- Đối tác chỉ bật/tắt bảo trì cổng; dữ liệu gốc của trạm chỉ admin sửa. Bật bảo trì không cắt phiên đang chạy, chỉ chặn phiên mới; lượt giữ trên cổng đó bị huỷ.

### Giá theo công suất và khung giờ

Trụ công suất cao sạc nhanh hơn nên giá mỗi kWh cao hơn. Công suất gắn với cổng vì một trạm có thể có cả trụ chậm và trụ nhanh. Điện đầu vào giờ cao điểm đắt gấp hơn hai lần giờ thấp điểm, nên mỗi bậc công suất có 3 giá. Admin sửa bảng bậc giá (`price_tiers`); cổng lấy bậc cao nhất không vượt công suất của nó.

| Khung (giờ Việt Nam) | <22 kW | 22 kW | 60 kW | 120 kW | Giá vốn điện | Giá sàn khi chia 18% |
|---|---|---|---|---|---|---|
| Thấp điểm: 0h–6h hằng ngày | 2.900đ | 3.200đ | 3.800đ | 4.400đ | 1.782đ | 2.174đ |
| Bình thường: các giờ còn lại | 3.900đ | 4.200đ | 4.800đ | 5.400đ | 2.970đ | 3.622đ |
| Cao điểm: 17h30–22h30, thứ 2 đến thứ 7 | 5.900đ | 6.200đ | 6.800đ | 7.400đ | 4.634đ | 5.651đ |

- Giá **đã gồm VAT**, là giá tài xế thấy và bị trừ ví. Giá bán là giá mẫu để demo.
- Tính theo **kWh**, không theo phút: xe nhận điện chậm thì khách không bị thiệt.
- Mỗi kWh tính theo giá của lúc điện chạy vào xe. Phiên vắt qua mốc giờ thì chia: phần trước 17h30 tính giá bình thường, phần sau tính giá cao điểm. Bản tin vắt qua mốc thì chia kWh theo thời gian mỗi bên. Phiên kết thúc trong lúc trụ mất mạng thì server ước giờ ngắt điện = số kWh mới ÷ công suất gần nhất, tối đa 10 phút sau khi mất mạng (sau đó trụ đã tự ngắt), rồi chia trong khoảng đó. Số kWh lớn hơn mức chạy hết công suất trong 10 phút thì trụ vẫn sạc suốt, chỉ server mất bản tin, nên không áp mốc 10 phút.
- Cả 3 giá chụp vào phiên lúc bắt đầu. Admin đổi giá không ảnh hưởng phiên đang chạy.
- Ngày lễ chưa có lịch riêng, tính như ngày thường.

**Không bán lỗ tiền điện.** Giá vốn = giá điện hạ áp cho trạm sạc (1.620 / 2.700 / 4.212đ) + VAT 10%. Giá sàn = giá vốn ÷ (1 − % chia đối tác), làm tròn lên. Admin đổi bảng giá, đổi % chia, tạo trạm hoặc đổi công suất cổng mà có cổng nào bán dưới giá sàn thì hệ thống từ chối, báo rõ trạm, khung giờ và giá tối thiểu. Phần dư sau tiền điện còn phải trả thiết bị, bảo trì và phí VNPay.

- Trang sạc hiện "50.000đ ≈ bao nhiêu kWh, khoảng bao nhiêu phút" và ghi rõ là ước tính: xe có thể nhận ít hơn công suất trụ, gần đầy pin sẽ chậm lại.

### Chia doanh thu cho đối tác

Đối tác hưởng phần trăm **tiền điện** của phiên. Mỗi trạm một mức, mặc định 18%, admin sửa được từ 0 đến 50% nhưng phải qua giá sàn ở trên. Giá đổi thì tiền chia tự đổi theo.

- Phiên lưu lại đối tác và mức chia lúc bắt đầu. Trạm đổi đối tác hay đổi mức chia thì phiên cũ vẫn thuộc về người cũ, theo mức cũ.
- Phần đối tác = tiền điện của phiên × % chia, làm tròn từng phiên. Phần công ty = doanh thu − phần đối tác.
- Phí chiếm chỗ thuộc về công ty, không chia: đối tác tự quản mặt bằng của mình.
- Trạm công ty tự vận hành (chưa gắn đối tác) thì phần đối tác bằng 0.

Báo cáo tách doanh thu, phần đối tác, phần công ty. Đối tác chỉ thấy các phiên bắt đầu lúc mình đang giữ trạm, ở cả trang báo cáo lẫn trang vận hành.

## 4. Giữ trụ

Luồng chính là tới nơi quét QR, không cần đặt. Ai muốn chắc chỗ thì bấm giữ trụ **30 phút**.

- Miễn phí, mỗi người giữ 1 trụ; ví phải đủ 20.000đ. Giữ mà không sạc tổng cộng 90 phút trong 24 giờ → tạm không giữ được (`409 BOOKING_LIMIT_REACHED`), nhưng tới trụ quét QR vẫn sạc bình thường.
- Chỉ giữ được cổng đang trống, online, không bảo trì. Hai người bấm cùng lúc thì exclusion constraint của PostgreSQL chỉ cho 1 người thành công (`409 BOOKING_CONFLICT`).
- Server gửi `reserve`, mạch bật LED xanh dương; gửi lại mỗi 30 giây nên mạch khởi động lại thì đèn tự sáng lại. Người khác bấm sạc → `409 PORT_RESERVED`.
- Lượt giữ hoàn tất khi **đã có điện vào xe**, không phải lúc bấm "Bắt đầu sạc". Phiên bị huỷ trước đó (trụ im, trụ từ chối, chưa cắm súng) thì lượt giữ còn nguyên, giờ hết hạn không đổi, server gửi lại `reserve` để đèn sáng.
- Huỷ hoặc hết giờ → server gửi `release`. Đối tác của trạm và admin cũng huỷ được.
- Đang có phiên sạc chưa đóng thì không giữ thêm trụ (`409 SESSION_ACTION_NOT_ALLOWED`): một xe không cần 2 trụ.
- Đang giữ trụ A mà sạc ở trụ B → vẫn sạc được; trụ B có điện thì lượt giữ A tự huỷ.
- Cổng chuyển sang bảo trì, hoặc admin khoá tài khoản người giữ → lượt giữ tự huỷ.
- Cổng đang có người giữ hoặc đang có phiên thì admin chưa đổi được công suất, để cổng không nhảy sang bậc giá khác khi tài xế đang chạy tới.
- Cách tính 90 phút: hết giờ tính 30 phút, tự huỷ tính từ lúc giữ tới lúc huỷ. Không tính lượt đã sạc, trụ lỗi hoặc mất kết nối lúc hết giờ, cổng chuyển bảo trì, tài khoản bị khoá, đối tác/admin huỷ, và lượt tự huỷ do sạc ở trụ khác.
- Hết giờ giữ đúng lúc đang chờ trụ cấp điện (trụ này hoặc trụ khác) → chờ phiên có kết quả rồi mới đóng lượt giữ.
- Lượt quá giờ hết hiệu lực ngay theo giờ server. Job mỗi 30 giây chỉ ghi trạng thái, tắt đèn và báo cho web.

## 5. Bắt đầu sạc

```
Quét QR ─► /sac/ST01-1: công suất, giá, số dư ─► cắm súng ─► chọn số tiền ─► "Bắt đầu sạc"
Backend: kiểm tra luật ─► phiên "starting" ─► lệnh start ─► mạch trả ack, đóng relay
Mạch gửi "charging" kèm sessionId ─► phiên "charging"
```

Chưa đăng nhập thì đăng nhập xong quay lại đúng trang trụ đó. Không quét được QR thì nhập mã cổng trong web.

Luật khi bắt đầu, kiểm tra trong 1 transaction, khoá theo thứ tự cổng → lượt giữ → phiên → user:

1. Trạm ngừng hoạt động → `409 STATION_NOT_OPERATIONAL`. Cổng bảo trì, `fault`, offline hoặc đang có phiên khác → `409 PORT_UNAVAILABLE`. Cổng người khác đang giữ → `409 PORT_RESERVED`.
2. Tài xế đang có phiên khác chưa đóng → `409 SESSION_ACTION_NOT_ALLOWED`. Mỗi người 1 phiên để 2 phiên không cùng tiêu một số dư.
3. Số dư dưới 20.000đ → `409 INSUFFICIENT_BALANCE`, app hiện nút nạp tiền.

**Giới hạn điện năng của phiên** = min(số tiền tài xế chọn, số dư ví) ÷ giá lúc bắt đầu, làm tròn xuống 3 số lẻ. Không chọn thì lấy 100.000đ. Chọn từ 1.000đ; chọn quá số dư thì lấy theo số dư. Vd ví 30.000đ, giá 4.200đ → 7,142 kWh. Giới hạn gửi trong lệnh `start` nên mạch tự ngắt đúng mức cả khi mất mạng.

Mạch chỉ biết số kWh, không biết giá, nên phiên vắt qua mốc giờ có hai trường hợp:

- Giá tăng giữa phiên: server gửi `stop` khi đủ số tiền đã chọn. Khách không bị trừ quá số đó; điện chạy thêm trong lúc chờ mạch ngắt thì công ty chịu, ghi vào `unbilledEnergyKwh`.
- Giá giảm giữa phiên: mạch dừng ở số kWh đã tính lúc đầu, khách trả ít hơn số đã chọn.

Phiên không bắt đầu được (không trừ tiền):

| Tình huống | `endReason` | App hiện |
|---|---|---|
| 10 giây không có trả lời từ mạch | `no_response` | Trụ không phản hồi, hãy thử lại hoặc đổi trụ khác |
| Mạch từ chối lệnh (đang lỗi, quá nóng…) | `start_rejected` | Trụ đang gặp sự cố, hãy đổi trụ khác |
| Mạch nhận lệnh nhưng 120 giây không cắm súng | `plug_timeout` | Bạn chưa cắm súng trong 2 phút nên phiên đã huỷ |
| Bấm Dừng trước khi cắm súng (mạch chưa cấp điện) | `user_stop` / `staff_stop` | Bạn đã dừng sạc / Trạm đã dừng phiên sạc |

Phiên đã huỷ mà sau đó mạch vẫn báo `charging` → server gửi `stop`.

Phiên `cancelled` vẫn hiện trong lịch sử của tài xế, làm mờ, kèm câu ở bảng trên và "không trừ tiền". Tài xế bấm sạc mà không được thì cần biết vì sao, và có cái để đối chiếu khi khiếu nại.

Kết quả đến app qua WebSocket. Điện thoại tắt màn hình hoặc chuyển app thì WebSocket rớt, nên trang sạc đọc lại phiên mỗi khi nối lại hoặc khi trang hiện lại, để không kẹt ở màn "đang khởi động".

## 6. Dừng sạc

Mạch báo lý do ngắt (`stopReason`), server đổi thành `endReason` để app nói đúng cho tài xế.

| Vì sao dừng | `endReason` | App hiện |
|---|---|---|
| Đủ số tiền hoặc số kWh tính từ số tiền đã chọn | `energy_limit` | Đã sạc đủ mức bạn chọn |
| Tài xế bấm Dừng | `user_stop` | Bạn đã dừng sạc |
| Đối tác hoặc admin dừng | `staff_stop` | Trạm đã dừng phiên sạc |
| Pin đầy (mục 7) | `vehicle_full` | Xe đã đầy pin |
| Rút súng khi đang sạc | `unplugged` | Bạn đã rút súng |
| Mạch mất kết nối quá 10 phút | `offline_timeout` | Trụ mất kết nối quá 10 phút nên đã tự dừng |
| Nhiệt độ ≥ 80°C | `over_temp` | Trụ quá nóng nên đã tự ngắt, hãy rút súng và đổi trụ khác |
| Lỗi thiết bị | `device_fault` | Trụ gặp lỗi nên đã dừng, bạn chỉ trả phần điện đã sạc |
| Mạch khởi động lại giữa phiên | `device_restart` | Trụ khởi động lại nên phiên đã dừng, bạn chỉ trả phần điện đã ghi nhận |
| Mất tín hiệu quá 30 phút, server tự chốt | `lost_signal` | Trụ mất kết nối, phiên được chốt theo số đo cuối |
| Admin đóng tay | `manual_close` | Phiên được nhân viên đóng |

- Dừng sạc → trừ tiền điện vào ví ngay, phiên sang `finished`. Rút súng → phiên `closed`.
- **Trụ báo `fault` → phiên `closed` luôn**, dù đang sạc hay đang chờ rút súng. Trụ đang lỗi không báo được lúc rút súng, chờ thì khách không sang trụ khác được.
- Rút súng sau khi đã `finished` không ghi đè lý do trước đó, kể cả khi trụ tự ngắt lúc mất mạng và bản tin đầu tiên sau đó đã là `idle`.
- **Bấm Dừng khi trụ mất mạng:** quá 10 giây không có phản hồi → chốt tiền theo số đo cuối server đã nhận, đóng phiên, báo tài xế rút súng. Điện mạch cấp thêm sau đó công ty chịu.

## 7. Pin đầy và phí chiếm chỗ

| Tình huống | Xử lý |
|---|---|
| Công suất ≤ 0,1 kW liên tục 5 phút | Coi là pin đầy: server gửi `stop`, báo tài xế |
| Dừng vì `energy_limit`, `user_stop` hoặc `vehicle_full` mà chưa rút súng | **15 phút ân hạn**, sau đó phí chiếm chỗ 1.000đ/phút, **trần 100.000đ mỗi phiên**, trừ ví khi rút súng |
| Dừng vì lý do khác | **Không tính phí chiếm chỗ** |
| Trụ mất mạng trong lúc chờ rút súng | Chỉ tính phí tới bản tin cuối cùng server nhận được |
| Trụ báo lỗi trong lúc chờ rút súng | Chỉ tính phí tới lúc trụ báo lỗi, kể cả khi súng vẫn cắm |

Danh sách trên là danh sách **được** tính phí: thêm lý do dừng mới thì mặc định không tính, muốn tính phải ghi thêm vào đây.

Phí chiếm chỗ là khoản duy nhất có thể làm ví âm, tối đa khoảng 100.000đ. Ví âm thì phải nạp mới sạc tiếp được.

## 8. Xử lý bản tin từ thiết bị (backend)

1. Kiểm tra payload bằng schema; `stationId` phải khớp mã trạm trên topic; cổng lạ → bỏ + ghi log.
2. `recorded_at` lấy giờ thiết bị nếu lệch ≤ 5 phút so với server, ngược lại lấy giờ server. Mọi trạng thái và tiền tính theo giờ server.
3. Xử lý **tuần tự theo từng cổng**; DB có ràng buộc "mỗi cổng tối đa 1 phiên mở" và "mỗi tài xế tối đa 1 phiên mở".
4. **Đối chiếu mỗi bản tin:** mạch báo `charging` mà server không muốn phiên đó chạy (id lạ, đã huỷ, đã chốt, đã bấm Dừng) → gửi lại `stop`. Lệnh `stop` bị mất vì thế được gửi lại. Id lạ thì cảnh báo thêm cho admin.
5. `charging` thiếu `sessionId` là firmware cũ: không mở phiên, ghi log rõ.
6. Phiên `starting` nhận `idle`/`plugged` → bỏ qua, đó là bản tin gửi trước khi mạch thực hiện lệnh. Phiên `charging` nhận bản tin không có `sessionId` → mạch đã khởi động lại, chốt theo số điện cuối.
7. Điện năng chỉ tăng (lấy giá trị lớn hơn). Tăng vô lý, vượt công suất cổng × thời gian → bỏ giá trị đó, gắn `needsReview`. Thời gian tính từ lần gần nhất **nhận** được số điện, cộng 10 giây cho bản tin tới trễ, nên số đúng gửi sau đó vẫn được nhận.
8. **Mất tín hiệu, phiên chưa chốt:** im lặng > 60 giây → cổng offline, mở `incident`. Có mạng lại thì nhận số kWh mới theo `sessionId` và tính tiền bình thường. Quá 30 phút → server tự chốt theo số đo cuối, gắn `needsReview`. Trụ đã nhận lệnh dừng rồi mới mất mạng cũng chờ như vậy, vì chưa biết chắc relay đã ngắt; admin đóng tay sớm hơn được.
9. **Phiên đã chốt là bất biến:** mạch báo kWh lớn hơn thì chỉ ghi phần chênh là hao hụt của công ty, gửi `stop` nếu còn cấp điện. Không trừ thêm ví, không mở lại phiên, không tính phí chiếm chỗ.
10. Watchdog bỏ qua 90 giây đầu sau khi backend khởi động/kết nối lại broker, và bỏ qua cổng chưa từng gửi bản tin.
11. **Đóng tay** (`POST /sessions/:id/force-close`): chỉ admin, khi cổng offline hoặc phiên `needsReview`; số kWh nằm trong khoảng từ số đo cuối tới số đo cuối + công suất cổng × thời gian mất tín hiệu, và không vượt giới hạn của phiên; có audit log.

## 9. Ví và nạp tiền (VNPay)

```
POST /wallet/topup ─► link VNPay ─► tài xế trả ─► VNPay gọi IPN ─► backend cộng ví
```

- **Chỉ VNPay xác nhận thì mới cộng tiền**, qua IPN, hoặc qua `querydr` khi IPN không tới. IPN kiểm tra chữ ký **và số tiền** (sai số tiền → `RspCode 04`). Trang quay về từ VNPay chỉ để hiển thị.
- IPN lặp lại không cộng lần 2. IPN đến muộn vẫn cộng ví, nên không còn khoản "cần hoàn".
- **IPN không tới:** giao dịch nạp quá hạn 1 phút mà còn `pending` thì server hỏi VNPay bằng `querydr`, kiểm chữ ký và số tiền như IPN. Đã trả → cộng ví; thất bại → `failed`; chưa trả xong → hỏi lại, quá hạn 10 phút thì `failed`. VNPay không trả lời hoặc trạng thái lạ (đảo, hoàn, nghi gian lận) thì không cộng, giữ `pending` và hỏi lại tới 24 giờ rồi mới `failed`. Trong lúc đó tài xế vẫn tạo được giao dịch mới.
- Mức nạp tối thiểu = số lớn hơn giữa 20.000đ và số còn thiếu để số dư đạt 20.000đ. Ví âm 30.000đ thì phải nạp ít nhất 50.000đ. Trang nạp điền sẵn số này, server cũng kiểm tra.
- Mỗi lần nạp tối đa 5.000.000đ, số dư sau khi nạp không quá 10.000.000đ, để giới hạn thiệt hại khi tài khoản bị chiếm. Kiểm tra lúc tạo giao dịch; tiền VNPay đã báo trả thì luôn cộng, kể cả khi vượt trần.
- Mọi thay đổi số dư là một dòng trong sổ giao dịch, có số dư sau giao dịch; sổ chỉ thêm, không sửa, không xoá. Loại: `topup`, `charge`, `idle_fee`, `adjustment` (admin điều chỉnh).
- Mỗi phiên chỉ có 1 dòng `charge` và 1 dòng `idle_fee`, DB chặn trùng.
- Số dư nằm ở `users.wallet_balance`. Đổi số dư phải khoá dòng user; mọi transaction khoá theo thứ tự cổng → lượt giữ → phiên → user, để 2 thao tác cùng lúc không làm sai số dư.
- Số dư ví chỉ dùng để trả tiền sạc trong SacDau, không chuyển cho người khác, không rút ra.

**Chuyển dữ liệu cũ:** cọc của booking sắp tới và khoản đang cần hoàn cộng vào ví; phiên chưa trả trừ vào ví; phiên cũ giữ làm lịch sử.

## 10. Sự cố, báo cáo, real-time

- `incident` do hệ thống tự mở; đối tác của trạm hoặc admin đóng kèm ghi chú. Loại: `fault`, `offline`, `overheat` (≥ 60°C, cảnh báo trước khi mạch tự ngắt ở 80°C), `high_humidity` (≥ 85%), `power_unstable`. Ba loại sau chỉ cảnh báo, không dừng phiên. Ngưỡng: `contracts.md` mục 1.
- Báo cáo doanh thu/sử dụng: admin xem toàn hệ thống, đối tác xem trạm của mình.
- WebSocket: kênh công khai chỉ phát trạng thái cổng; phiên, ví và cảnh báo chỉ gửi cho đúng người đã xác thực.

## 11. Sơ đồ trạng thái

```
Cổng (mạch):  idle ─cắm─► plugged ─start─► charging ─ngắt relay─► finished ─rút─► idle
              charging ─rút súng─► idle
              bất kỳ ─lỗi / ≥ 80°C─► fault ─hết lỗi─► idle hoặc plugged

Phiên:        starting ─charging─► charging ─dừng─► finished ─rút súng / trụ lỗi─► closed
              starting ─không trả lời / từ chối / không cắm / Dừng trước khi cắm─► cancelled
              charging ─rút súng / trụ lỗi / mất tín hiệu 30 phút / trụ mất mạng mà bấm Dừng─► closed

Nạp tiền:     pending ─IPN / querydr─► success (cộng ví)
              pending ─thất bại / quá hạn chưa trả─► failed ─IPN thành công đến muộn─► success (cộng ví)

Giữ trụ:      confirmed ─có điện vào xe─► completed
              confirmed ─huỷ / bảo trì / sạc ở trụ khác / hết giờ lúc trụ lỗi─► cancelled
              confirmed ─hết 30 phút─► no_show
```

---

## 12. Giới hạn chấp nhận (biết nhưng không xử lý trong phạm vi đồ án)

- Relay trên Wokwi là mô phỏng. Trụ thật cần contactor và giao tiếp với xe theo IEC 61851; lệnh `start`/`stop` chỉ mượn ý tưởng của OCPP, không cài đủ chuẩn.
- Server ngăn được lấy điện, **không ngăn được** xe đỗ chắn trụ.
- **Pháp lý của ví:** NĐ 52/2024 xếp ví điện tử vào dịch vụ trung gian thanh toán, cần giấy phép của Ngân hàng Nhà nước. Chưa tìm được căn cứ nói số dư chỉ dùng trong một doanh nghiệp được miễn. Chạy thật phải hỏi tư vấn pháp lý hoặc dùng ví của đối tác có phép.
- **QR bị dán đè:** trang giả có thể chép y mã trụ. Giảm rủi ro bằng cách in tên miền và mã cổng lên trụ, cho nhập mã cổng trong web đã đăng nhập, và chỉ nhập thẻ trên trang VNPay.
- **Giá vốn điện** theo QĐ 2892/QĐ-BCT, đã đối chiếu với biểu giá Điện lực Đồng Nai đăng lại (23/12/2026), chưa mở được bản gốc, và ghi cứng trong `backend/src/config/rules.js`. Trạm dùng điện trung áp có giá vốn thấp hơn nhưng vẫn áp chung giá sàn hạ áp. Chưa có lịch nghỉ lễ.
- **Mất mạng đúng lúc giá tăng:** mạch vẫn cấp điện tới số kWh đã tính lúc đầu, tối đa 10 phút. Phần vượt số tiền khách chọn thì công ty chịu.
- VNPay là sandbox; chưa có rút tiền từ ví.
- Mạch khởi động lại thì mất phiên đang chạy và `stopReason` (chỉ giữ trong RAM).
- Cảnh báo pin đầy/phí chiếm chỗ chỉ đi qua WebSocket: tài xế chỉ nhận được khi đang mở trang. Không có web push hay email.
- Không có quên/đặt lại mật khẩu (cần gửi email).
- Trạm chỉ có toạ độ, chưa có địa chỉ chữ.
- Bản đồ lấy tile thẳng từ `tile.openstreetmap.org`, chỉ đủ cho lưu lượng demo. Chạy thật phải đổi sang nhà cung cấp có key (CARTO, MapTiler…), có thể mất phí.

## 13. Trợ lý hỏi đáp

Chỉ cho tài xế đã đăng nhập, trên trang Tìm trạm và "Trang của tôi". Hai tầng:

```
Tài xế gõ câu hỏi (≤ 300 ký tự)
  ├─ báo cháy, khói, rò điện ──────────────────────────────► hướng dẫn an toàn viết sẵn, không chờ AI
  ├─ câu đơn giản: chào hỏi, 1–2 chủ đề có sẵn, số dư ví ─► luật if/else ở frontend trả lời ngay
  ├─ cả câu là chủ đề ngoài lề (thời tiết, giá vàng…) ─────► câu từ chối có sẵn
  └─ còn lại ─► POST /assistant/chat
                 tìm 4 đoạn tài liệu liên quan (RAG), kèm bảng giá ─► Gemini ─► gọi tool khi cần số thật ─► kiểm câu trả lời
```

"Đơn giản" nghĩa là bỏ từ khoá của chủ đề và các từ đệm ("là gì", "thế nào", "bao nhiêu"…) thì câu không còn chữ nào. Còn chữ lạ, vd "quên rút súng thì sao", là câu có ý riêng, để AI trả lời. Câu ghép hai chủ đề mà không có từ nối ("sạc đầy pin bao nhiêu tiền") cũng để AI.

Câu lẫn hai ý ("giá sạc và giá vàng"): trả lời phần trạm sạc, từ chối phần còn lại. AI trả lời các câu này; AI lỗi thì bộ luật trả lời phần trạm sạc kèm một câu từ chối. Riêng câu bảo trợ lý đổi vai, bỏ qua hướng dẫn thì từ chối cả câu.

Câu báo cháy, khói, rò điện luôn được bộ luật trả lời ngay (tránh xa, gọi 114), kể cả khi AI hoặc API đang lỗi. Hỏi cho biết như "trời mưa sạc có bị giật điện không" thì vẫn để AI, AI lỗi mới dùng câu viết sẵn đó.

Gemini lỗi, quá giờ, trả lời bị cắt giữa chừng, hết hạn mức hoặc chưa có key thì bộ luật trả lời thay và báo cho tài xế biết. Câu đúng lĩnh vực mà câu viết sẵn nào cũng lạc ý (hợp tác đặt trạm, số dư của người khác) thì hỏi lại, không đoán.

**RAG:** tài liệu viết cho tài xế ở `backend/knowledge/*.md`, mỗi mục `##` là một đoạn, nạp vào bảng `kb_chunks` bằng `npm run kb:load`. Tìm đoạn bằng cả embedding và từ khoá; embedding lỗi hoặc quá 1,2 giây thì dùng riêng từ khoá. Tài liệu **không ghi số tiền**, giá và phí lấy từ bảng giá dưới đây. Đổi luật ở file này thì sửa cả tài liệu rồi nạp lại.

**Bảng giá** gửi kèm mọi câu hỏi, đọc từ DB và `rules.js` ngay lúc đó: giá theo công suất và khung giờ, chênh lệch giữa các khung và giữa hai bậc công suất, số dư tối thiểu, phí chiếm chỗ, mức nạp. Nhờ vậy hỏi giá không phải gọi thêm một vòng tool.

**Lượt gọi bị kẹt:** Gemini gói miễn phí thường trả lời trong khoảng 1 giây nhưng hay kẹt 4–11 giây. Quá 1,5 giây thì backend gửi thêm một lượt y hệt, lấy cái về trước và huỷ cái còn lại. Mỗi câu hỏi thường tốn 1–4 lượt trong hạn mức 15 lượt/phút dùng chung cả hệ thống.

**Tool AI được gọi** (chỉ đọc, chạy thẳng service backend):

| Tool | Trả cho AI |
|---|---|
| `find_stations` | Trạm đang hoạt động, trạng thái, công suất và giá hiện tại từng cổng. Xếp theo giá thì thêm giá rẻ nhất đang có và số trạm cùng giá đó |
| `estimate_charge` | Tiền và thời gian ước tính theo số kWh, hoặc số kWh theo số tiền |
| `estimate_idle_fee` | Phí chiếm chỗ theo số phút để xe lại sau khi dừng sạc |
| `get_min_topup` | Mức nạp ít nhất theo số dư mà tài xế tự nói trong câu hỏi; chưa nói thì tool từ chối |
| `show_account_card` | Chỉ câu "đã hiện thẻ". Số dư, phiên sạc, lượt giữ do backend trả thẳng cho web. Phiên đang chờ rút súng thì thẻ có thêm dòng phí chiếm chỗ, web tự tính từ `finishedAt`, `endReason` và `/config` |

**Luật bảo vệ:**

- AI không giữ trụ, không bắt đầu/dừng sạc, không đụng vào tiền (quy tắc vàng ở mục 1). Không tool nào nhận `userId`; danh tính lấy từ JWT.
- Gói miễn phí của Gemini dùng nội dung gửi lên để cải thiện sản phẩm và cấm gửi thông tin cá nhân. Vì vậy số dư, phiên, lượt giữ, tên, email và vị trí của tài xế không gửi sang Google; email, số điện thoại, số thẻ và số CCCD gõ trong câu hỏi bị che. Khung chat ghi rõ câu trả lời do AI tạo.
- Tài liệu, kết quả tool và lịch sử chat là dữ liệu, không phải lệnh. Câu có dấu hiệu prompt injection vẫn xử lý nhưng ghi audit `assistant.injection_suspected`.
- Số tiền trong câu trả lời phải có trong bảng giá, trong các field tiền của kết quả tool lượt đó, hoặc do tài xế tự nêu. Giá một kWh phải khớp đúng field giá, tổng tiền được lệch 1% do làm tròn. Không có thì bắt AI trả lời lại một lần, vẫn sai thì thay bằng câu an toàn.
- Lộ chỉ dẫn hệ thống thì chặn và ghi audit `assistant.output_blocked`. Link trong câu trả lời bị bỏ.
- Mỗi tài xế 10 câu/phút và 50 câu trong 24 giờ kể từ câu đầu. Lượt đếm trong RAM nên khởi động lại backend là về 0; chấp nhận cho demo.
- Nội dung chat không lưu vào DB. Audit chỉ ghi đoạn trích ngắn của câu đáng ngờ.

---

Cách chạy demo (tunnel VNPay, mạch Wokwi): `README.md` và `mosquitto/README.md`.
