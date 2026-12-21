# Chia phần học plugin — nhóm 6, chủ đề 35

Lúc thi, ai trình bày đoạn nào phải trả lời được câu hỏi của giảng viên về đoạn đó, không đẩy hết cho một người. File này chia plugin thành 6 phần theo bảng "Demo khi thi" trong [`PHAN_CONG.md`](PHAN_CONG.md). Mỗi phần ghi: cần hiểu gì, đọc ở đâu, tự làm thử ra con số nào, giảng viên có thể hỏi gì.

Cách chạy plugin từng bước: [`HUONG_DAN_SU_DUNG.md`](HUONG_DAN_SU_DUNG.md).

## Ai cũng phải làm được

Trước **20/12**, mỗi người tự làm trên máy mình:

1. Cài plugin, chạy lần 2 trong `HUONG_DAN_SU_DUNG.md` ra đúng **221/665 (33,23%)**.
2. Nói được trong 3 câu: đề yêu cầu gì, plugin làm gì, ra kết quả gì.
3. Đọc qua phần của 5 người còn lại để biết ai trả lời câu nào. Giảng viên hỏi trúng phần người khác thì chuyển câu hỏi cho đúng người.

Buổi chạy thử ngày 25–26/12: mỗi người hỏi người khác 2 câu trong cột "Giảng viên có thể hỏi" của người đó.

| Người | Phần | Slide |
|---|---|---|
| Huấn | 1. Đề bài và kết quả số liệu | 1, 2, 12 |
| Phong | 2. Dữ liệu và hệ toạ độ | 3, 4, 5 |
| Tiệp | 3. Cài đặt, giao diện và kiểm tra lỗi | 6, 7, 11 |
| Dương | 4. Chạy đúng đề và hiển thị | 8, 9, 13 |
| Việt | 5. Giải thuật và code | 10, 14, 18 |
| Phi | 6. Mở rộng với trạm sạc | 15, 16 |

---

## 1. Huấn — đề bài và kết quả số liệu

**Cần hiểu**
- Đề 35 có 4 yêu cầu: chọn lớp đơn vị và chọn 1/nhiều đơn vị; chọn lớp khách hàng; nhập bán kính và nơi lưu kết quả; tạo lớp vùng phục vụ, thống kê số KH được phục vụ, hiển thị, kiểm tra kết quả. Với mỗi yêu cầu phải chỉ ra được ô nào trong plugin đáp ứng.
- "Dễ tiếp cận" trong bài này nghĩa là làng nằm trong bán kính phục vụ, tính theo đường thẳng.
- Ý nghĩa các con số của lần chạy 2: 221/665 (33,23%), vùng trống 560,553 km², theo dân 619.420 người (39,67%). Phần so sánh với trạm sạc chuyển sang Phi.
- Plugin ghi số liệu thống kê vào Log khi chạy xong: tổng KH được phục vụ, tỉ lệ, diện tích vùng trống.

**Đọc**: `README.md` mục "Kết quả mẫu", `HUONG_DAN_SU_DUNG.md` mục 6.

**Tự làm thử**: chạy 12 đơn vị, mở bảng thuộc tính lớp vùng phục vụ, sắp xếp theo `so_kh`. Lương Tài nhiều nhất (40), Trung tâm thí nghiệm điện ít nhất (14). Xuất bảng ra CSV (#40): chuột phải lớp → *Export → Save Features As… → CSV*.

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Cộng `so_kh` ra 279, sao tổng lại là 221? | Các vùng chồng nhau. Một làng nằm trong 2 vùng được đếm ở cả 2, nhưng trong tổng chỉ tính một lần |
| Đơn vị nào phục vụ nhiều nhất, vì sao? | Lương Tài, 40 làng trong bán kính 3 km. Chỉ vào bản đồ: quanh đơn vị này làng dày hơn các nơi khác |
| 33% có nghĩa là gì? | 2/3 số làng nằm cách đơn vị điện lực gần nhất hơn 3 km |

## 2. Phong — dữ liệu và hệ toạ độ

**Cần hiểu**
- 3 lớp đầu vào: `DonViQuanLyDienLucBacNinh` (22 điểm, trường `ten`, `phanCapQL`, `Tỉnh cũ`), `DiaDanhDanCu` (665 làng), `KhuVucNghienCuu` (Bắc Ninh cũ, 820 km²).
- Trường `Tỉnh cũ` chia ra Bắc Ninh 12, Bắc Giang 9, 1 đơn vị bỏ trống. Dữ liệu dân cư chỉ phủ Bắc Ninh cũ, nên 10 đơn vị ngoài Bắc Ninh cũ không có làng nào trong bán kính.
- Hệ toạ độ: dữ liệu của môn ở **EPSG:32648** (WGS 84 / UTM 48N, đơn vị mét). Trạm sạc ở EPSG:4326 (độ). Buffer phải làm trên hệ mét.
- Phần dân số (#54): gán dân số xã `DanSoPXa2025` cho từng làng, rồi chọn làm *Trường trọng số*.

**Đọc**: `README.md` mục "Dữ liệu".

**Tự làm thử**: mở bảng thuộc tính 3 lớp, đếm số dòng. Xem hệ toạ độ ở *Properties → Information*. Chạy plugin không lọc (22 đơn vị) cũng ra 221, rồi giải thích được vì sao.

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Sao không dùng EPSG:4326? | 4326 tính bằng độ, buffer 3000 sẽ thành 3000 độ. Plugin chặn hệ địa lý và báo lỗi |
| Lớp `DuongBo_VN2000` khác gì `DuongBo`? | Ở hệ VN-2000, lệch khoảng 200 m. Bài này không dùng lớp đó |
| Khách hàng là làng, sao không phải hộ dân? | Bộ dữ liệu không có điểm hộ dân. Làng là đơn vị nhỏ nhất có toạ độ. Có dân số thì dùng làm trọng số |

## 3. Tiệp — cài đặt, giao diện và kiểm tra lỗi

**Cần hiểu**
- Cài từ ZIP. Plugin gồm: `metadata.txt` (tên, version, QGIS tối thiểu 3.32), `plugin.py` (nút toolbar và menu), `provider.py` (nhóm *Vùng phục vụ* trong Processing Toolbox), `algorithms/service_area.py` (thuật toán), `styles/` (màu kết quả).
- Ý nghĩa từng ô trong hộp thoại, ô nào bắt buộc, ô nào tuỳ chọn.
- Hai cách chọn đơn vị: chọn trên bản đồ rồi tick *Selected features only*, hoặc gõ biểu thức lọc.
- Chọn thư mục/tên lớp kết quả: `…` → *Save to File…*.
- Các thông báo lỗi và cách sửa (`HUONG_DAN_SU_DUNG.md` mục 7). Slide 11 "Bốn chỗ dễ sai" do Tiệp trình bày: cộng `so_kh` ra 279 nhưng tổng là 221; biểu thức lọc được kiểm tra cú pháp trước khi chạy; lọc ra rỗng thì báo lỗi; chọn hệ địa lý làm hệ đo thì báo lỗi.

**Đọc**: `HUONG_DAN_SU_DUNG.md` toàn bộ, `README.md` mục "Cài plugin".

**Tự làm thử**: gỡ plugin rồi cài lại từ ZIP trên một máy chưa có repo (#56). Cố ý gõ sai biểu thức, chọn EPSG:4326 để thấy plugin báo lỗi. Chụp ảnh hộp thoại cho hướng dẫn.

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Giao diện tự vẽ hay dùng sẵn? | Dùng khung Processing của QGIS. Mỗi tham số khai báo trong `initAlgorithm` tự thành một ô. Nhờ vậy có sẵn nút *Run as Batch* và chạy được trong Model Builder |
| Chọn nhiều đơn vị thế nào? | Ctrl + bấm chọn trên bản đồ rồi tick *Selected features only*, hoặc biểu thức lọc |
| Lưu kết quả ở đâu? | Mỗi ô kết quả chọn được file (`.gpkg`, `.shp`…) và đặt tên. Để trống thì tạo lớp tạm |

## 4. Dương — chạy đúng đề và hiển thị

**Cần hiểu**
- Chạy trọn lần 1 và lần 2 trong `HUONG_DAN_SU_DUNG.md` trước mặt giảng viên, không vấp.
- 4 lớp kết quả: lớp nào là gì, màu gì, thuộc tính gì.
- Style nằm trong `vung_phuc_vu/styles/*.qml`. Plugin tự áp style khi nạp lớp, gom 4 lớp vào một nhóm và đặt điểm KH nằm trên vùng. Đổi màu: sửa file `.qml`, giữ nguyên tên file.
- Print Layout "Bản đồ vùng phục vụ (template môn)" dựng từ `BanDoBacNinh.qpt`: khổ A0, tỉ lệ 1:50.000, chú giải tự cập nhật (slide 13).

**Đọc**: `HUONG_DAN_SU_DUNG.md` mục 4–6, style mẫu của môn trong `SanPhamMau/Style/qml/`.

**Tự làm thử**: chỉnh style một lớp trong QGIS, *Properties → Style → Save Style* đè lên file `.qml`, cài lại plugin, chạy lại xem màu mới. Làm print layout có chú giải, thước tỉ lệ, mũi tên bắc.

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Màu có tự lên không hay phải chỉnh tay? | Tự lên. Plugin nạp file `.qml` khi đưa lớp vào bản đồ |
| Nhãn "29 KH" lấy từ đâu? | Biểu thức nhãn trên trường `so_kh` của lớp vùng phục vụ |
| Vùng trống là gì? | Phần khu vực nghiên cứu không nằm trong vùng phục vụ nào. Đó là nơi nên đặt thêm đơn vị |

## 5. Việt — giải thuật và code

**Cần hiểu**
- Các bước trong `processAlgorithm`: lọc đơn vị (`native:extractbyexpression`) → đổi về hệ phẳng (`native:reprojectlayer`) → `native:buffer` → đếm (`native:countpointsinpolygon`) → tách KH được/chưa được phục vụ (`native:extractbylocation`, giao / không giao) → vùng trống (`native:dissolve` + `native:difference`).
- Gọi thuật toán native với `is_child_algorithm=True`, không lặp từng đối tượng bằng Python, nên chạy vài giây.
- Kiểm tra chéo: SQL `ST_Distance <= 3000` qua GDAL, ngoài QGIS, cũng ra 221.
- Diện tích một vùng 28,254 km², sát πr² = 28,27 km². Buffer xấp xỉ hình tròn bằng 24 đoạn mỗi góc phần tư.

**Đọc**: `vung_phuc_vu/algorithms/service_area.py`, `README.md` mục "Dùng plugin".

**Tự làm thử**: làm lại các bước bằng tay trong Processing Toolbox (Buffer → Count Points in Polygon → Extract by Location), so với kết quả của plugin.

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Khoảng cách đường thẳng có sát thực tế không? | Không hẳn, đây là giới hạn của bài. Hướng mở rộng: đo theo mạng đường bộ bằng *Service area (from layer)* trên lớp `DuongBo` |
| Sao không viết vòng lặp Python? | Thuật toán native viết bằng C++, có chỉ mục không gian, nhanh hơn nhiều với lớp lớn |
| Làng nằm đúng trên đường biên vùng thì sao? | Dùng điều kiện *intersects* nên vẫn tính là được phục vụ |

## 6. Phi — mở rộng với trạm sạc

**Cần hiểu**
- 46 trạm sạc lấy từ OpenStreetMap, truy vấn Overpass ngày 23/11, giữ các trạm trong Bắc Ninh cũ. 43 trạm là VinFast. File `data/stations_osm.geojson`, EPSG:4326. Nguồn © OpenStreetMap contributors, giấy phép ODbL.
- Plugin nhận lớp này làm "đơn vị" mà không cần sửa gì, vì tự đổi 4326 → 32648 trước khi buffer.
- Kết quả: 420/665 (63,16%), vùng trống 322,857 km², theo dân 1.082.433 người (69,32%). Số làng được phục vụ và diện tích được phủ đều gần gấp đôi so với 12 đơn vị điện lực (slide 15 so sánh hai lần chạy).
- Bản đồ web SacDau dùng lớp vùng trống để admin biết nên đặt trạm mới ở đâu (#27, #29). Đoạn này chỉ nói 1–2 phút, không nói đặt chỗ, VNPay, IoT.

**Đọc**: `README.md` mục "Trạm sạc OSM".

**Tự làm thử**: nạp `stations_osm.geojson`, chạy plugin với lớp này làm đơn vị, không lọc, ra 420/665. Quay video dự phòng (#58).

**Giảng viên có thể hỏi**
| Hỏi | Ý trả lời |
|---|---|
| Dữ liệu trạm lấy ở đâu, có đáng tin không? | OSM do cộng đồng đóng góp, không có số cổng. Đã lọc theo khu vực nghiên cứu, không có cặp trạm nào cách nhau dưới 50 m nên không phải gộp trùng |
| Lớp ở hệ khác thì plugin xử lý thế nào? | Bước reproject đưa mọi lớp về hệ phẳng đã chọn trước khi buffer |
| Ứng dụng thực tế? | Vùng trống cho biết khu vực thiếu trạm. Đặt trạm mới ở đó rồi chạy lại plugin để xem tỉ lệ phủ tăng bao nhiêu |
