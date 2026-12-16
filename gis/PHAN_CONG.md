# Phân công nhóm 6 — môn HTTTKG, chủ đề 35

Plugin QGIS xác định vùng phục vụ và số khách hàng dễ tiếp cận dịch vụ ngành điện, phần mở rộng dùng trạm sạc SacDau. Đề, dữ liệu, cách cài plugin: [`README.md`](README.md). Mỗi việc là một GitHub Issue nhãn `mon:gis`, tiến độ theo dõi ở đó; [`docs/ROADMAP.md`](../docs/ROADMAP.md) mục GIS chỉ còn tổng quan, Việt/Phi cập nhật. File này chỉ ghi ai làm gì. Ai duyệt, ai quyết: [`docs/QUY_TAC_LAM_VIEC_NHOM.md`](../docs/QUY_TAC_LAM_VIEC_NHOM.md) mục 9.

Điểm: plugin + hướng dẫn + báo cáo 40%, slide + trình bày 60%. Mỗi người tự trình bày phần mình làm, nên ai cũng phải có một phần chạy được để demo. Ai học phần nào của plugin để trả lời giảng viên: [`HOC_PLUGIN.md`](HOC_PLUGIN.md). Cách chạy plugin: [`HUONG_DAN_SU_DUNG.md`](HUONG_DAN_SU_DUNG.md).

**Thi ngày 28/12/2026.** Phân công chia lại ngày 14/12.

## Thành viên

| | Họ tên | Trong SacDau | Phụ trách chính (GIS) | Issue |
|---|---|---|---|---|
| 1 | Hoàng Tùng Dương | — | Style bản đồ, gộp slide | #52, #53 |
| 2 | Đỗ Minh Huấn | Người 3 | Số liệu, kịch bản demo, nhắc tiến độ | #40, #41, #42, #44, #45 |
| 3 | Nguyễn Bảo Phi | Người 2 | Bản đồ web (đã xong), video dự phòng phần SacDau | #58 |
| 4 | Nguyễn Văn Phong | — | Dân số làm trọng số | #54, #55 |
| 5 | Nguyễn Huy Tiệp | — | Đóng gói plugin, hướng dẫn cài đặt, gộp báo cáo | #56, #57 |
| 6 | Nguyễn - Serov Trọng Việt | Người 1, trưởng nhóm | Nối style và trọng số vào plugin, nạp trạm vào DB, plugin đọc PostGIS, phần giải thuật | #22, #28, #37, #38, #39 |

## Lịch tới ngày thi

| Hạn | Việc |
|---|---|
| 16/12 | Dương, Phong, Tiệp làm xong mục "Bắt đầu" bên dưới: plugin chạy ra đúng kết quả mẫu trên máy mình |
| 20/12 | PR các việc code/dữ liệu vào `main`: style (Dương), dân số (Phong), bản nháp hướng dẫn (Tiệp). Quá hạn chưa có PR thì Việt nhận việc đó, người kia chuyển sang báo cáo và slide |
| 22/12 | Việt chốt plugin, Tiệp đóng gói bản cuối và cài thử lại |
| 23/12 | Mọi người gửi phần báo cáo cho Tiệp, slide cho Dương |
| 24/12 | Tiệp gộp xong báo cáo, Dương gộp xong slide |
| 25–26/12 | Chạy thử trọn demo 2 lần trên máy dùng để thi, đo giờ (Huấn). Phi quay xong video dự phòng |
| 27/12 | Không sửa code nữa |

## Việc từng người

### 1. Dương — style và slide

- Style `.qml` cho 4 lớp kết quả (vùng phục vụ, KH được phục vụ, KH chưa được phục vụ, vùng trống), dựa theo style trong `SanPhamMau/Style` của môn. File để trong `vung_phuc_vu/styles/`, Việt nối vào code.
- Print layout trong QGIS, xuất ảnh bản đồ cho 2 lần chạy (đơn vị điện lực và trạm sạc) cho báo cáo và slide.
- Gộp slide cả nhóm, giữ một mẫu thống nhất.
- Báo cáo: phần trình bày bản đồ.

### 2. Huấn — số liệu và kịch bản demo

- Nhắc tiến độ GIS trên các issue `mon:gis`, comment góp ý PR (không duyệt/merge, mục 9 QUY_TAC).
- Bảng tổng hợp theo đơn vị (đơn vị, số KH, tỉ lệ) xuất CSV để đưa vào báo cáo.
- Viết kịch bản demo khoảng 10 phút, mỗi người một đoạn (bảng "Demo khi thi" bên dưới). Chạy thử trọn kịch bản trên máy sẽ dùng để thi, đo giờ.
- Comment vào #43 ghi rõ giáo viên có đồng ý dùng SacDau làm phần mở rộng không.
- Báo cáo: phân tích yêu cầu, hệ toạ độ (dữ liệu môn ở EPSG:32648, trạm sạc ở 4326, đo trên hệ phẳng), kết quả số liệu, bảng phân công.

### 3. Phi — phần mở rộng SacDau

- Bản đồ web (vị trí người dùng, chỉ đường, lớp vùng trống chỉ admin thấy) đã xong ở #27, #29.
- Quay video khoảng 2 phút cho đoạn demo SacDau, dùng khi máy hoặc mạng lỗi lúc thi.
- Báo cáo: phần mở rộng với SacDau.

### 4. Phong — dân số làm trọng số

- Gán dân số xã (`DanSoPXa2025`) cho từng làng để dùng làm trường trọng số, ra "số dân được phục vụ" thay vì chỉ số làng. Cách chia dân số xã cho các làng phải ghi rõ trong báo cáo.
- Đối chiếu kết quả có trọng số với kết quả mẫu trong `README.md`.
- Báo cáo: phần dữ liệu (bộ dữ liệu của môn, 46 trạm sạc OSM, dân số).

### 5. Tiệp — đóng gói và báo cáo

- Nén plugin thành `.zip` (lệnh ở `README.md`), cài thử trên một máy chưa có repo (QGIS 3.44 LTR), ghi lại lỗi gặp phải. Đóng gói lại bản cuối sau khi Việt chốt plugin.
- Viết hướng dẫn cài đặt và sử dụng, kèm ảnh chụp giao diện plugin.
- Gộp báo cáo của cả nhóm thành một file (hướng dẫn + báo cáo), soát trình bày trước khi nộp.
- Báo cáo: phần giao diện plugin.

### 6. Việt — plugin và tích hợp SacDau

- Nối style của Dương và trường trọng số của Phong vào plugin, chốt plugin trước 22/12.
- Nạp 46 trạm vào DB SacDau qua `POST /stations`, lấy `code` từ `data/stations_osm.geojson`.
- Chạy plugin với lớp trạm sạc đọc thẳng từ PostGIS của SacDau.
- Kiểm `frontend/public/vung_trong.geojson` có phải xuất từ plugin không, chưa đúng thì xuất lại (#28).
- Hỗ trợ code cho Dương, Phong, Tiệp.
- Báo cáo: phần giải thuật.

## Demo khi thi

Khoảng 10 phút, mỗi người trình bày đoạn mình làm. Thứ tự chốt trong kịch bản của Huấn (#41).

| Đoạn | Người | Nội dung |
|---|---|---|
| Mở đầu | Huấn | Đề 35, yêu cầu bài toán |
| Dữ liệu | Phong | Các lớp dữ liệu, hệ toạ độ, dân số gán cho làng |
| Cài đặt, giao diện | Tiệp | Cài plugin từ ZIP, giải thích tham số |
| Chạy đúng đề | Dương | Chọn đơn vị điện lực, ra 4 lớp kết quả có style |
| Giải thuật | Việt | Các bước xử lý, kiểm tra chéo bằng SQL, chạy có trọng số |
| Kết quả | Huấn | Bảng số liệu, so sánh đơn vị điện lực (33%) và trạm sạc (63%) |
| Mở rộng SacDau | Phi, Việt | Khoảng 2 phút: bản đồ web có vùng trống; tạo trạm mới trong vùng trống rồi chạy lại plugin từ PostGIS |

Đoạn SacDau chỉ giữ nếu giáo viên đồng ý (#43), và không trình bày đặt chỗ, VNPay, IoT. Đoạn này cần Docker, backend và mạng; lúc thi lỗi thì chiếu video của Phi.

## Báo cáo và slide

| Phần báo cáo | Người viết |
|---|---|
| Phân tích yêu cầu | Huấn |
| Dữ liệu | Phong |
| Hệ toạ độ, kết quả số liệu | Huấn |
| Giải thuật | Việt |
| Giao diện, hướng dẫn cài đặt/sử dụng | Tiệp |
| Trình bày bản đồ | Dương |
| Mở rộng với SacDau | Phi |
| Phân công | Huấn |

Tiệp gộp báo cáo, Dương gộp slide. File báo cáo và slide để ngoài repo (Google Drive của nhóm), repo chỉ giữ code và dữ liệu nhỏ.

## Bắt đầu (cho Dương, Phong, Tiệp)

1. Cài Git và QGIS 3.44 LTR.
2. Clone repo, rồi bật hook của nhóm: `git config core.hooksPath .githooks`.
3. Lấy bộ dữ liệu của môn từ Huấn, đặt vào `gis/data/raw/BacNinh/` (không commit, xem `README.md`).
4. Cài plugin theo `README.md` mục "Cài plugin", chạy thử ra đúng kết quả mẫu.
5. Làm trên nhánh của mình, đã tạo sẵn trên GitHub: `git checkout Duong` (hoặc `Phong`, `Tiep`), rồi `git merge origin/main` vì nhánh đang ở bản ngày 23/11. Mở PR vào `main`, Việt hoặc Phi duyệt. Hook `pre-push` chặn nếu bạn push nhầm lên `main` hay nhánh người khác.
6. Chỉ sửa trong `gis/`. PR có file ngoài `gis/` sẽ bị CI `scope-guard` báo đỏ và không merge được. Cần đổi thứ gì ở ngoài thì nhắn Việt hoặc Phi.
7. Không commit dữ liệu môn (`.shp`, `.dbf`…), project QGIS (`.qgz`) hay file > 1 MB: CI `files-guard` chặn.
8. Gửi `git config user.name` của mình cho Việt hoặc Phi để ghi vào `.github/members.txt`.

Dùng AI agent (Codex, Claude Code, Gemini…) thì theo [`AGENTS.md`](../AGENTS.md): agent phải đọc tài liệu trước, commit và PR không được có dòng ghi công AI. Quy tắc nhóm đầy đủ: [`docs/QUY_TAC_LAM_VIEC_NHOM.md`](../docs/QUY_TAC_LAM_VIEC_NHOM.md).
