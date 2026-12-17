# Hướng dẫn sử dụng plugin "Vùng phục vụ ngành điện"

Cho người chưa từng chạy plugin. Làm hết các bước dưới đây, kết quả phải ra đúng con số ở bước 4 và bước 5. Dữ liệu, hệ toạ độ, giải thuật: [`README.md`](README.md). Chia phần học cho từng người: [`HOC_PLUGIN.md`](HOC_PLUGIN.md).

Cần có: QGIS **3.44 LTR** (bản tối thiểu là 3.32) và bộ dữ liệu "Bo du lieu thuc hanh QGIS nganh dien++ Bac Ninh" (xin Huấn).

## 1. Cài plugin

**Cách 1: từ file ZIP** (dùng cách này khi thi và khi nộp bài)

1. Lấy file `vung_phuc_vu.zip` từ Việt, hoặc tự nén theo lệnh ở `README.md` mục "Cài plugin".
2. QGIS → *Plugins → Manage and Install Plugins… → Install from ZIP* → chọn file → *Install Plugin*.
3. QGIS cảnh báo cài plugin từ file ZIP thì bấm *Yes*.
4. Sang tab *Installed*, kiểm **Vùng phục vụ ngành điện** đã được tick.

**Cách 2: junction tới repo** (cho người sửa code). Sửa code xong chỉ cần nạp lại plugin. Lệnh ở `README.md` mục "Cài plugin".

Cài xong, trên toolbar có thêm một nút, và trong menu *Plugins* có thêm mục *Vùng phục vụ*.

## 2. Nạp dữ liệu

*Layer → Add Layer → Add Vector Layer*, nạp 3 lớp trong `Data Goc/`:

| Lớp | Đường dẫn | Vai trò |
|---|---|---|
| `DonViQuanLyDienLucBacNinh.shp` | `DuLieuDienLuc/DonViQuanLyDienLuc/` | Đơn vị phục vụ (22 điểm) |
| `DiaDanhDanCu.shp` | `DuLieuNenDiaLy/HaTangDanCu/` | Khách hàng (665 điểm) |
| `KhuVucNghienCuu.shp` | `DuLieuNenDiaLy/BienGioiDiaGioi/` | Khu vực nghiên cứu, dùng để tính vùng trống |

Muốn bản đồ đẹp thì nạp thêm `DuongBo.shp` và `MatNuocSongSuoi.shp`. Style mẫu của môn nằm trong `SanPhamMau/Style/qml/`: chuột phải vào lớp → *Properties → Style → Load Style*.

Hệ toạ độ project để **EPSG:32648** (góc dưới bên phải cửa sổ QGIS).

## 3. Mở hộp thoại plugin

Có 3 cách, cách nào cũng mở ra cùng một hộp thoại:

- bấm nút plugin trên toolbar;
- *Plugins → Vùng phục vụ → Vùng phục vụ và khách hàng*;
- *Processing → Toolbox*, gõ "vùng phục vụ".

| Ô | Điền gì | Ghi chú |
|---|---|---|
| Lớp đơn vị phục vụ | `DonViQuanLyDienLucBacNinh` | Tick *Selected features only* để chỉ dùng các đơn vị đang chọn trên bản đồ |
| Lọc đơn vị | Để trống, hoặc nhập biểu thức | Bấm nút `ε` bên cạnh để mở trình soạn biểu thức |
| Lớp khách hàng (điểm) | `DiaDanhDanCu` | Chỉ nhận lớp điểm |
| Trường trọng số | Để trống | Chọn một trường số (vd dân số) thì lớp vùng phục vụ có thêm cột `tong_ts` và log in thêm tổng dân, dân được phục vụ |
| Bán kính phục vụ (m) | `3000` | |
| Hệ toạ độ phẳng | Giữ `EPSG:32648` | Chọn EPSG:4326 sẽ báo lỗi, vì hệ này tính bằng độ |
| Khu vực nghiên cứu | `KhuVucNghienCuu` | Để trống thì không tính vùng trống |
| 4 ô kết quả | Để `[Create temporary layer]`, hoặc bấm `…` → *Save to File…* | Lưu ra file để chọn thư mục và đặt tên lớp |

## 4. Chạy lần 1: chọn vài đơn vị trên bản đồ

1. Bấm vào lớp đơn vị trong *Layers*, chọn công cụ *Select Features* (hoặc phím tắt mặc định), giữ **Ctrl** và bấm vào 3 đơn vị Kinh Bắc, Từ Sơn, Quế Võ. Muốn biết điểm nào là đơn vị nào thì dùng *Identify* hoặc mở bảng thuộc tính.
2. Mở plugin, tick *Selected features only* ở ô lớp đơn vị, điền các ô khác như bảng trên.
3. Ở ô *Vùng phục vụ*, bấm `…` → *Save to File…*, lưu ra `vung_phuc_vu.gpkg` trong một thư mục tuỳ ý.
4. Bấm **Run**.

Kết quả đúng:

- Tab *Log*: `3 đơn vị, bán kính 3000 m: 76/665 khách hàng được phục vụ (11.43%)`, diện tích vùng trống `736.313 km²`.
- Bảng thuộc tính lớp vùng phục vụ, cột `so_kh`: Kinh Bắc 29, Từ Sơn 28, Quế Võ 19.

## 5. Chạy lần 2: lọc bằng biểu thức

1. Bỏ chọn trên bản đồ (*Edit → Select → Deselect All*). Mở lại plugin, bỏ tick *Selected features only*.
2. Ô *Lọc đơn vị*: `"Tỉnh cũ" = 'Bắc Ninh'`. Tên trường đặt trong nháy kép, giá trị đặt trong nháy đơn.
3. **Run**.

Kết quả đúng: `12 đơn vị, bán kính 3000 m: 221/665 khách hàng được phục vụ (33.23%)`, vùng trống `560.553 km²`.

Các biểu thức lọc khác dùng được:

```
"ten" LIKE '%Từ Sơn%'
"phanCapQL" = 'Quản lý địa phương'
"Tỉnh cũ" = 'Bắc Ninh' AND "phanCapQL" = 'Quản lý địa phương'
```

## 6. Đọc kết quả

Mỗi lần chạy, plugin thêm vào *Layers* một nhóm, vd `Vùng phục vụ 3000 m - 12 đơn vị`, gồm 4 lớp đã tô màu sẵn:

| Lớp | Hiển thị | Thuộc tính |
|---|---|---|
| Khách hàng được phục vụ | Chấm xanh | Thuộc tính gốc của làng |
| Khách hàng chưa được phục vụ | Chấm đỏ | Thuộc tính gốc của làng |
| Vùng phục vụ | Vòng tròn xanh, nhãn "29 KH" dưới đơn vị | Thuộc tính đơn vị, cộng `so_kh` (số KH trong vùng), `ban_kinh_m`, `dt_km2` |
| Vùng trống | Gạch chéo cam | `dt_km2` |

Bốn con số tổng nằm trong tab *Log* của hộp thoại: tổng khách hàng, số được phục vụ, tỉ lệ %, diện tích vùng trống. Có chọn *Trường trọng số* thì thêm dòng `Theo "dan_so": …/… được phục vụ (…%)`: cộng trọng số trên lớp khách hàng được phục vụ, mỗi làng tính một lần.

Cộng cột `so_kh` của 12 đơn vị ra **279**, lớn hơn 221. Lý do: một làng nằm trong 2 vùng chồng nhau được đếm ở cả 2 vùng, nhưng trong tổng số "được phục vụ" nó chỉ được tính một lần.

## 7. Lỗi hay gặp

| Thấy gì | Sửa thế nào |
|---|---|
| Không có nút plugin, không có menu *Vùng phục vụ* | *Plugins → Manage and Install Plugins → Installed*, tick **Vùng phục vụ ngành điện** |
| `Biểu thức lọc đơn vị sai cú pháp` | Tên trường phải trong nháy kép `"…"`, giá trị trong nháy đơn `'…'` |
| `Không còn đơn vị nào sau khi lọc` | Biểu thức đúng cú pháp nhưng không khớp đơn vị nào. Kiểm lại chính tả, dấu tiếng Việt |
| `Hệ toạ độ đo phải là hệ phẳng` | Ô hệ toạ độ đang là hệ địa lý (vd 4326). Đổi lại `EPSG:32648` |
| Ra 221 nhưng muốn ra 76 | Quên tick *Selected features only*, hoặc chưa chọn đơn vị trên bản đồ |
| Lớp lưu ra file không hiện trên bản đồ | Trong hộp thoại, tick *Open output file after running* ở ô đó |
| Lớp kết quả không có màu | Plugin cài thiếu thư mục `styles/`. Cài lại từ ZIP mới |
