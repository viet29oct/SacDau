# Spec kiểm thử giao diện SacDau (cho testing agent)

Agent đọc file này để kiểm thử giao diện end-to-end rồi báo lỗi. File lập ngày 23/12/2026 từ code ở commit `dd0e3c6`. Code đã đổi mà khác với file này thì ghi nhận chỗ khác, không coi ngay là lỗi.

Ký hiệu dùng trong file:

- `[NEEDS_CONFIRMATION]`: repo không nói rõ. Ghi lại điều quan sát được, không tự kết luận đúng hay sai. Danh sách gom ở mục 7.
- **Đã chạy**: đã thấy thật khi chạy frontend với API giả ngày 23/12/2026. **Đọc code**: mới suy từ code, chưa chạy.

## 0. Luật bắt buộc, đọc trước khi mở trình duyệt

1. **Không sửa code**, không commit, không push, trừ khi được giao rõ.
2. **Chỉ test trên `localhost`.** Không test domain công khai: nó có thể dùng chung backend và DB với máy dev.
3. **Không giải captcha.** Gặp captcha Cloudflare thì dừng, xem mục 1.3.
4. **Không tự dừng hoặc khởi động lại backend đang chạy.** Hỏi người giao việc. Cũng không chạy backend thứ hai trên cùng DB và broker, vì hai bên sẽ cùng xử lý bản tin của trụ.
5. **Không chạy `npm run demo:reset`** (xoá dữ liệu ST01) và không chạy `npm test` trên DB dev.
6. Dữ liệu tự tạo phải có tiền tố `UIT` (tên `UIT …`, email `uit+<số>@sacdau.test`, mã trạm `UIT<số>`). Giao diện không có chức năng xoá, nên tạo càng ít càng tốt.
7. Chỉ khoá tài khoản, ngừng trạm, đổi công suất trên dữ liệu `UIT` của mình. Bảng giá: chép lại giá trị cũ trước khi lưu thử, xong thì trả lại.
8. Không cài thêm thư viện vào repo. Repo chưa có Playwright hay Cypress; công cụ test để ngoài repo.
9. Ảnh và báo cáo để ngoài repo, mặc định `../ui-audit/<yyyy-mm-dd>/`.

## 1. Context & Scope

### 1.1 Nguồn đối chiếu

Khi hai nguồn lệch nhau thì theo thứ tự này:

| Thứ tự | File | Dùng để |
|---|---|---|
| 1 | `docs/LUONG_NGHIEP_VU.md` | Hành vi đúng của giữ trụ, phiên sạc, ví, giá; câu hiện cho từng `endReason` |
| 2 | `docs/contracts.md` | Endpoint, field, error code, sự kiện WebSocket |
| 3 | `docs/FEATURES.md` | Tính năng nào có, tính năng nào đã cắt |
| 4 | `frontend/src/tokens.css` | Màu, cỡ chữ, khoảng cách, bo góc |

**Không dùng `frontend/design.md` làm chuẩn.** File đó tả màu cobalt, bo góc 0, font Chivo Mono; `tokens.css` thật là xanh lá, bo góc 28px, font Archivo.

### 1.2 Những thứ dự án không có

Không báo thiếu các mục này:

| Không có | Hệ quả khi test |
|---|---|
| Dark mode (`color-scheme: light`, không có token tối) | Chỉ kiểm: máy đặt giao diện tối thì trang vẫn sáng và đọc được |
| Thư viện i18n, chữ tiếng Việt viết thẳng trong JSX | Thay "thiếu key" bằng tìm chữ tiếng Anh lọt ra, `undefined`, `null`, `NaN`, `[object Object]` |
| Phân trang | `/lich-su` hiện hết, `/vi` hiện 50 giao dịch, `/station-dashboard` hiện 10 phiên đã xong |
| Bộ lọc trên URL | F5 là về mặc định ở mọi trang |
| `data-testid` | Dùng role, label, id, chữ (mục 1.7) |
| Optimistic update | Giao diện đổi sau khi server trả lời |
| Quên mật khẩu, đặt chỗ theo giờ, check-in, cọc, hoàn tiền | Đã cắt, `docs/FEATURES.md` mục 3 |

### 1.3 Môi trường

Có 2 chế độ. Mỗi kịch bản ở mục 3 ghi rõ dùng chế độ nào.

**Chế độ MOCK**: chỉ chạy frontend, công cụ test chặn và trả lời thay API. Dùng cho layout, mã lỗi, payload rỗng, response chậm, các trạng thái khó tạo thật. Không đụng DB.

```bash
# Git Bash, trong frontend/
VITE_API_URL=http://localhost:3999 VITE_TURNSTILE_SITE_KEY= npx vite --port 5199 --strictPort
```

- Biến trên dòng lệnh thắng `.env`. Phải dùng Git Bash: PowerShell không đặt được biến môi trường rỗng, `.env` sẽ được dùng lại và captcha hiện ra.
- Mock phải trả đúng khung `{ "success": true, "data": …, "error": null }`, kèm header `Access-Control-Allow-Origin: http://localhost:5199` và `Access-Control-Allow-Credentials: true`, và trả lời cả `OPTIONS`.
- Object lấy mẫu ở `docs/contracts.md` mục 3. Dễ thiếu: `ChargingSession.energyBands` (luôn là mảng), `Station.ports` (ít nhất 1 cổng), `Station.location`.

**Chế độ REAL**: backend thật, DB dev, trụ giả.

| Thành phần | Giá trị |
|---|---|
| Frontend | `http://localhost:5173`. Backend chỉ cho CORS từ origin trong `FRONTEND_URL`, cổng khác sẽ bị chặn |
| Backend | `http://localhost:3000`, kiểm bằng `GET /health` → `{"status":"ok","db":"connected"}` |
| Bản build | `npm run build && npx vite preview --port 5173`. Không để cổng mặc định 4173, bị chặn CORS |
| Trụ giả | `cd backend && npm run fake-station -- --station ST01`, rồi gõ `plug 1`, `unplug 1`, `full 1`, `fault 1`, `temp 65`, `offline 90`, `status`. Không chạy cùng lúc với mạch Wokwi ST01 |
| IPN giả | `cd backend && ALLOW_DEV_SCRIPTS=1 npm run fake-ipn -- <txnRef>` |

Điều kiện phải có trước khi chạy REAL, thiếu thì báo người giao việc:

- [ ] Captcha tắt ở **cả hai** đầu: `VITE_TURNSTILE_SITE_KEY` và `TURNSTILE_SECRET_KEY` cùng để trống, hoặc cùng dùng key test (có ghi trong hai file `.env.example`). Lúc lập file này, máy dev đang bật key thật, nên agent không đăng nhập được.
- [ ] Chạy đúng một backend, `mosquitto/stations.local` có mật khẩu của `ST01`.
- [ ] Có mật khẩu của 3 tài khoản ở mục 1.4.

**Giới hạn tần suất** (`backend/src/middleware/rateLimiter.js`):

| Route | Giới hạn mỗi IP | Cách làm |
|---|---|---|
| `POST /auth/login` | 10 lần / 15 phút, **tính cả lần đúng** | Mỗi vai trò đăng nhập 1 lần, lưu cookie (storage state) dùng lại cho mọi viewport |
| `POST /auth/register` | 10 lần / giờ | Đăng ký thật tối đa 2 lần, còn lại dùng MOCK |

Cookie `sd_access`, `sd_refresh` là HttpOnly, JS không đọc được. Access token sống 15 phút, frontend tự gọi `/auth/refresh`.

**Cấu hình trình duyệt:** locale `vi-VN`, múi giờ `Asia/Ho_Chi_Minh`, cho phép vị trí tại `21.046362, 105.785214` (cổng ĐH Điện lực, chỗ đặt ST01). Có thêm một lượt riêng với múi giờ `UTC` và một lượt với `prefers-reduced-motion: reduce`.

### 1.4 Vai trò và tài khoản

| Vai trò | Nhãn trên giao diện | Trang sau đăng nhập | Tài khoản |
|---|---|---|---|
| Khách | — | — | — |
| `driver` | Tài xế | `/driver-dashboard` | `e2e-driver@sacdau.test` / `matkhau123` (theo `README.md`) |
| `owner` | Quản lý trạm | `/station-dashboard` | `quanly.bacninh@sacdau.vn` / `matkhau123` (ví dụ trong `README.md`) |
| `admin` | Quản trị viên | `/reports` | `[NEEDS_CONFIRMATION]` người giao việc cấp, tạo bằng `npm run create-admin` |

Dữ liệu dev trên máy lập file: 47 trạm đang hoạt động, 94 cổng, giá đúng bảng ở `LUONG_NGHIEP_VU.md` mục 3. Hai điều cần biết:

- Ví của `e2e-driver` có 18.001đ, dưới mức 20.000đ, nên phải chạy E07 (nạp ví) trước E08 (sạc).
- `ST01` **không** thuộc `quanly.bacninh`, tài khoản này giữ `BN001`…`BN046` là các trạm không có mạch, luôn "Mất kết nối". Muốn thử trang quản lý với trụ chạy thật thì dùng admin, hoặc xin tài khoản owner của ST01 `[NEEDS_CONFIRMATION]`.

### 1.5 Viewport

| Mã | Kích thước | Phạm vi |
|---|---|---|
| D | 1440×900 | mọi màn hình |
| L | 1280×720 | mọi màn hình |
| M | 390×844 | mọi màn hình |
| T | 768×1024 | mọi màn hình. Thêm vào vì CSS có luật riêng cho khoảng 641–1023px (`stations.css`) và menu gọn từ 960px trở xuống, ba cỡ trên không chạm tới |
| S | 360×740 | chỉ `/driver-dashboard`, `/sac/:code`, `/vi`, `/lich-su`: `driver.css` đổi cách xuống dòng dưới 368px |

Các mốc CSS: 640px, 760px (landing), 960px (menu), 1024px, 1100px (landing).

### 1.6 Màn hình và quyền

| Mã | Route | Khách | driver | owner | admin | Component |
|---|---|---|---|---|---|---|
| S01 | `/` | ✓ | ✓ | ✓ | ✓ | `LandingPage` |
| S02 | `/login` | ✓ | ✓ | ✓ | ✓ | `LoginPage` |
| S03 | `/register` | ✓ | ✓ | ✓ | ✓ | `RegisterPage` |
| S04 | `/gioi-thieu`, `/tin-tuc`, `/ho-tro`, đường dẫn lạ | ✓ | ✓ | ✓ | ✓ | `InfoPlaceholderPage`, `NotFoundPage` |
| S05 | `/payment-result` | ✓ | ✓ | ✓ | ✓ | `PaymentResultPage` |
| S06 | `/driver-dashboard` | → `/login` | ✓ | → `/` | → `/` | `DriverDashboardPage` |
| S07 | `/sac` | → `/login` | ✓ | → `/` | → `/` | `ChargeCodePage` |
| S08 | `/sac/:code` | → `/login` | ✓ | → `/` | → `/` | `ChargePage` |
| S09 | `/vi` | → `/login` | ✓ | → `/` | → `/` | `WalletPage` |
| S10 | `/lich-su` | → `/login` | ✓ | → `/` | → `/` | `SessionHistoryPage` |
| S11 | `/stations` | → `/login` | ✓ | ✓ chỉ xem | ✓ chỉ xem | `StationsPage` |
| S12 | `/station-dashboard` | → `/login` | → `/` | ✓ | ✓ thêm "Đóng tay" | `StationDashboardPage` |
| S13 | `/admin/users` | → `/login` | → `/` | → `/` | ✓ | `AdminUsersPage` |
| S14 | `/admin/stations` | → `/login` | → `/` | → `/` | ✓ | `AdminStationsPage` |
| S15 | `/reports` | → `/login` | → `/` | ✓ | ✓ thêm "Tiền nạp ví" | `ReportsPage` |
| S16 | Trợ lý, nổi ở mọi trang của tài xế (đặt trong `Layout`), chuyển trang vẫn giữ khung chat | — | ✓ | — | — | `ChatAssistant` |
| S17 | Thanh điều hướng của S06–S15 | — | ✓ | ✓ | ✓ | `Navbar` |

Chưa đăng nhập mà mở trang cần quyền: về `/login`, đăng nhập xong quay lại đúng trang đó. Sai vai trò: về `/`, không có thông báo.

### 1.7 Chọn selector

Theo thứ tự: role + tên (`getByRole('button', { name: 'Bắt đầu sạc' })`) → nhãn (`getByLabel('Số tiền sạc (đ)')`) → `id` → chữ hiển thị. Class chỉ dùng khi không còn cách nào.

`id` có sẵn: `#email`, `#password`, `#password-confirm`, `#name`, `#port-code`, `#charge-amount`, `#topup-amount`, `#station` (chọn trạm), `#force-energy`, `#force-note`, `#resolve-note`, `#owner-name`, `#owner-email`, `#owner-password`, `#station-name`, `#station-code`, `#station-lat`, `#station-lng`, `#station-share`, `#station-port-<i>`, `#station-search`, `#tier-kw-<i>`, `#tier-<offPeak|normal|peak>-<i>`, `#from`, `#to`, `#assistant-input`.

### 1.8 Lỗi console được phép

Không tính là bug:

- 401 của `GET /users/me` và `POST /auth/refresh` khi mở trang lúc chưa đăng nhập. App hỏi server để biết có đăng nhập hay không.
- WebSocket kết nối lỗi trong chế độ MOCK (thử lại mỗi 3 giây).
- Lỗi tải ô bản đồ `tile.openstreetmap.org` hoặc Google Fonts khi mất mạng. Ghi chú lại, không xếp là bug của app.
- Lỗi 4xx/5xx do chính kịch bản cố ý tạo.

`pageerror` thì **luôn** là bug.

`npm run dev` bật StrictMode nên mỗi request lúc mở trang chạy **2 lần**. Muốn đếm request thì đo phần tăng thêm sau thao tác, hoặc chạy bản build.

## 2. Ma trận kiểm thử

### 2.1 Kiểm chung cho mọi màn hình

Chạy cho từng màn hình ở từng viewport. Mục 2.2 chỉ ghi phần riêng của từng trang.

| Mã | Kiểm gì | Đạt khi |
|---|---|---|
| **LAY-1** | Tràn ngang | Hàm bên dưới trả mảng rỗng |
| **LAY-2** | Chồng chéo | Không chữ hay nút nào bị phần tử khác che, kể cả thanh điều hướng dính trên cùng và nút "Hỏi trợ lý" nổi (T, D: góc dưới; M: trên thanh đầu trang) |
| **LAY-3** | Cuộn hết trang | Nút cuối cùng vẫn bấm được, không nằm dưới thanh nổi |
| **LAY-4** | Tên dài | Thử hai mức: tên trạm 29 ký tự (dài nhất trong DB dev, vd `Trạm sạc Omoda & Jaecoo BN039`) và khoảng 70 ký tự (backend cho nhập tới 200); họ tên 100 ký tự (mức tối đa). Xuống dòng hoặc cắt gọn, không đẩy vỡ khung. Lỗi chỉ có ở mức 70 ký tự thì xếp Minor |
| **LAY-5** | Nhiều dữ liệu | Chạy S11, S12, S14, S15 với 47 trạm như DB dev, không chỉ 2–3 trạm |
| **TYP-1** | Chữ | Đúng chính tả, đủ dấu, không có chữ Anh lọt ra, không `undefined`/`NaN`/`null` |
| **TYP-2** | Số | Tiền dạng `50.000đ`, kWh dùng dấu phẩy thập phân, giờ 24h |
| **TYP-3** | Tương phản | Chữ thường ≥ 4,5:1, chữ lớn (≥ 24px, hoặc ≥ 18,66px đậm) ≥ 3:1. Đo trên màu thật sau khi render |
| **TYP-4** | Màu trạng thái | Cùng một trạng thái thì cùng màu ở mọi trang: trống, đã xong xanh; đang dùng cam; lỗi, bảo trì, mất kết nối đỏ; trạm không dùng được, phiên huỷ xám. Màu lấy từ `--state-*` trong `tokens.css` |
| **INT-1** | Hover, focus | Tab tới đâu thấy viền focus tới đó |
| **INT-2** | Nút khoá | Đang gửi thì `disabled` và `aria-busy="true"` |
| **INT-3** | Bấm đúp nút gửi | Đúng **1** request ghi |
| **INT-4** | Đang tải | Có khung xương hoặc chữ `role="status"`, không nháy trạng thái rỗng trước khi có dữ liệu |
| **NET-1** | API trả 500 | Hiện "Lỗi máy chủ" trong `role="alert"`, có cách thử lại, thanh điều hướng còn dùng được |
| **NET-2** | Mất mạng | Hiện "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại sau ít phút." |
| **NET-3** | 502 trả HTML | Hiện "Không đọc được phản hồi từ server" |
| **NET-4** | Response chậm 5 giây | Trạng thái đang tải giữ nguyên, không trắng trang |
| **NAV-1** | Mở thẳng URL, F5 | Cùng trang, cùng dữ liệu; bộ lọc về mặc định |
| **NAV-2** | Back, Forward | Về đúng trang, không lỗi console |
| **NAV-3** | Tiêu đề tab | `<tên trang> · SạcĐâu`, tên trang theo mục trên thanh điều hướng, vd `Ví · SạcĐâu`, `Sạc ST01-1 · SạcĐâu`. URL gõ chữ hoa (`/VI`) vẫn ra đúng tiêu đề. Trang chủ giữ tiêu đề trong `index.html` |
| **A11Y-1** | Thứ tự Tab | Theo thứ tự nhìn thấy; lần Tab đầu tiên ra "Bỏ qua thanh điều hướng" (`/login`, `/register`: "Bỏ qua tới biểu mẫu") |
| **A11Y-2** | Tên cho phần tử bấm được | Nút, link, ô nhập nào cũng có tên đọc được |
| **A11Y-3** | Tiêu đề | Đúng 1 `h1` |
| **A11Y-4** | Vùng chạm ở M, S | ≥ 24×24px là bắt buộc, 44×44px là nên có |
| **CON-1** | Console | Không có `pageerror`, không có lỗi ngoài mục 1.8 |

**Đo tràn ngang.** Có hai cái bẫy, nên đừng dùng cách đo quen tay:

- `base.css` đặt `overflow-x: clip` cho `html, body`: `document.documentElement.scrollWidth` **vẫn báo bằng bề rộng màn hình dù trang đang tràn**.
- Trang chủ bọc trong `.lx` cũng `overflow: clip`: phần thừa bị **cắt mất**, không cuộn tới được. Bỏ qua các phần tử nằm trong khung `hidden`/`clip` là bỏ sót lỗi.

Hàm này tính cả nội dung bị khung cha cắt, chỉ bỏ qua khung cuộn được và bản đồ:

```js
() => {
  const loi = [];
  for (const e of document.body.querySelectorAll('*')) {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || e.closest('[aria-hidden="true"], .leaflet-container')
      || getComputedStyle(e).visibility === 'hidden') continue;
    const coChu = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!coChu && !e.matches('button, a, input, select, textarea, img:not([alt=""])')) continue;
    let trai = 0, phai = innerWidth, cuonDuoc = false;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (/auto|scroll/.test(o)) { cuonDuoc = true; break; }
      if (/hidden|clip/.test(o)) {
        const q = p.getBoundingClientRect();
        trai = Math.max(trai, q.left); phai = Math.min(phai, q.right);
      }
    }
    if (!cuonDuoc && (r.right > phai + 1 || r.left < trai - 1))
      loi.push(`${e.tagName}.${e.className} "${(e.textContent || e.id).trim().slice(0, 24)}" ${Math.round(r.left)}..${Math.round(r.right)}, khung ${Math.round(trai)}..${Math.round(phai)}`);
  }
  return loi;
}
```

Chạy hàm này ở cả 360px cho mọi trang, kể cả trang không nằm trong phạm vi viewport S. Hàm chỉ xét chữ và nút, không xét khung thẻ, nên vẫn phải nhìn ảnh chụp.

Bảng trong `.ops-table-wrap` được phép cuộn ngang bên trong khung của nó.

### 2.2 Theo từng màn hình

#### S01 — Trang chủ `/`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Chờ 5 giây cho hiệu ứng mở trang chạy xong rồi mới chụp. Hero co theo cả rộng lẫn cao màn hình. Thanh trên dính ở top 14px. Thẻ "Cổng sạc lúc này" không đè lên tiêu đề; từ 960px trở xuống thẻ nằm dưới hai nút với cỡ thật (Q12). Ba tab trạm hiện tên từ chữ đầu, kể cả chữ "Trạm" (Q31) |
| Typography & Copy | Số ở khối "Trạm nào còn cổng trống?" là số cố định, có nhãn "Số liệu minh hoạ". Nhãn này cũng có ở thẻ bước 1, và ở thẻ "Cổng sạc lúc này" khi cổng đang sạc (% pin, kW là số minh hoạ) hoặc khi đang hiện trạm mẫu (Q27). Trạng thái cổng ghi như ở `/stations`. Giá ở `#bang-gia` khớp bảng giá thấp điểm và cao điểm |
| Interactive & States | Lọc Tất cả / Còn trống / Hết cổng kết hợp 7/11/22 kW; "Hết cổng" + "22 kW" ra "Không có trạm nào khớp bộ lọc…". Biểu đồ giá: kéo chuột, phím ← →, đổi 3 kiểu xe |
| Forms | Không có |
| Data & Network | `GET /stations` lỗi hoặc rỗng: thẻ hero chuyển sang trạm mẫu có nhãn "Số liệu minh hoạ", không báo lỗi `[NEEDS_CONFIRMATION]` |
| Navigation | `#ban-do`, `#hanh-trinh`, `#bang-gia` cuộn đúng khối, tiêu đề không bị thanh trên che. Đã đăng nhập: nút trên header là "Vào trang của tôi". Chưa đăng nhập, ở M: header có cả "Đăng nhập" và "Đăng ký" (Q11). Thẻ của vai trò khác ghi "Bạn đang đăng nhập bằng tài khoản …", không có nút (Q13) |
| Accessibility | Hộp "Cần đăng nhập" có "Đóng", "Đăng ký", "Đăng nhập" (R16): đóng bằng Esc, bấm ra ngoài, nút "Đóng"; Tab không thoát ra ngoài; đóng xong focus về nút đã mở |

#### S02 — Đăng nhập `/login`, S03 — Đăng ký `/register`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Thẻ form nổi trên nền pin động, nền không che form. Ở M khi bàn phím mở vẫn thấy nút gửi. Nút gửi màu chanh như các trang khác (R18) |
| Typography & Copy | Bong bóng báo lỗi của trình duyệt theo ngôn ngữ trình duyệt; đặt locale `vi-VN` trước khi kết luận |
| Interactive & States | Nút đổi "Đăng nhập" → "Đang đăng nhập…" → "Đã sạc đầy · đang vào…". **Chuyển trang sau 1,6 giây**, chờ ít nhất 2,5 giây. Nút con mắt hiện/ẩn mật khẩu |
| Forms & Validation | Lỗi hiện ở **một** `role="alert"` trên nút gửi, không gắn từng ô: đây là thiết kế hiện tại. Gửi lỗi xong dữ liệu trong form còn nguyên. Câu cần khớp ở bảng dưới |
| Data & Network | 401, 403 `ACCOUNT_DISABLED`, 409, 429 đều hiện `error.message` |
| Navigation | Link "Đăng ký" ↔ "Đăng nhập" giữ trang cần quay lại. Đã đăng nhập mà mở `/login`: phải về trang chính theo vai trò (Q14). `/register` chưa chốt, vẫn thấy form |
| Accessibility | Tên toàn dấu cách, mật khẩu nhập lại sai: focus nhảy về ô sai |

| Trường hợp | Câu phải hiện |
|---|---|
| Sai email hoặc mật khẩu (cùng một câu) | Email hoặc mật khẩu không đúng |
| Tài khoản bị khoá, đúng mật khẩu | Tài khoản đã bị khoá, liên hệ quản trị viên |
| Quá 10 lần | Thử đăng nhập quá nhiều lần, vui lòng thử lại sau |
| Họ tên toàn dấu cách (đăng ký) | Hãy nhập họ tên |
| Nhập lại không khớp | Mật khẩu nhập lại không khớp |
| Email đã có | Email đã được sử dụng |
| Mật khẩu 7 ký tự | Trình duyệt chặn (`minlength=8`), không có request |
| Email `a@b` (thiếu tên miền cấp trên) | Trình duyệt cho qua, server trả: Email không hợp lệ |

#### S04 — Trang tạm và 404

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Thẻ thông báo ở giữa, đủ nút ở cả 4 viewport |
| Typography & Copy | "Trang đang được xây dựng, quay lại sau nhé." / "Không tìm thấy trang này." |
| Navigation | "Về trang chủ", "Xem trạm sạc" chạy đúng. Ba trang tạm không có link nào trỏ tới, chỉ vào được bằng URL |
| Nhóm khác | Theo mục 2.1 |

#### S05 — Kết quả thanh toán `/payment-result`

| Nhóm | Kiểm |
|---|---|
| Interactive & States | Chờ xác nhận: hỏi lại mỗi 2 giây trong 30 giây, sau đó hiện "Chưa nhận được xác nhận từ VNPay." và nút "Kiểm tra lại" |
| Data & Network | **Không được báo thành công chỉ vì URL có `status=success`.** Mở thẳng `/payment-result?status=success&txnRef=gia` phải ra "Đã nhận kết quả từ VNPay.", không phải "Nạp tiền thành công". `?status=failed&reason=invalid_signature` ra "Không xác minh được kết quả." |
| Navigation | Nạp từ trang sạc thì nút chính là "Quay lại trang sạc" về đúng `/sac/<mã>`; nạp từ ví thì "Về ví". F5 sau khi thành công vẫn ra "Nạp tiền thành công"; kiểm trên bản build (Q25) |
| Nhóm khác | Theo mục 2.1. Không có tham số: "Chưa có kết quả thanh toán." |

#### S06 — Trang của tài xế `/driver-dashboard`

Thẻ lớn chỉ hiện **một** trạng thái, ưu tiên từ trên xuống. Dựng từng trạng thái bằng MOCK:

| Điều kiện | `h1` chứa | Nút chính |
|---|---|---|
| Phiên `starting` | Đang khởi động trụ | Mở trang sạc |
| Phiên `charging` | Đang sạc ở | Mở trang sạc |
| Phiên `finished` | Đã dừng sạc, hãy rút súng | Mở trang sạc |
| Đang giữ trụ | đang giữ cho bạn | Mở trang sạc, "Huỷ giữ trụ" |
| Số dư < `minBalance` của `/config` (đang là 20.000đ) | Số dư thấp | Nạp tiền |
| Không có gì | Quét mã QR trên trụ để bắt đầu sạc | Nhập mã cổng |

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | M, S: bảng "Phiên gần đây" ẩn cột Ngày và Điện, đưa xuống dòng phụ dưới tên trạm |
| Interactive & States | Đếm ngược giữ trụ "Còn mm:ss" giảm mỗi giây. Cảnh báo WebSocket (`alert`) hiện tối đa 3 dòng, đóng được từng dòng. Rỗng: "Chưa có phiên sạc nào. Lượt đầu tiên sẽ hiện ở đây." |
| Data & Network | `/sessions/me` hoặc `/wallet` lỗi: "Không tải được dữ liệu" + "Thử lại". Riêng `/bookings/me` lỗi thì trang vẫn hiện bình thường |
| Nhóm khác | Theo mục 2.1 |

#### S07 — Nhập mã cổng `/sac`

| Nhóm | Kiểm |
|---|---|
| Forms & Validation | Ô trống hoặc toàn dấu cách: nút "Mở trang sạc" khoá. Gõ ` st01-1 ` → mở `/sac/ST01-1`. Enter cũng gửi được |
| Nhóm khác | Theo mục 2.1 |

#### S08 — Trang sạc `/sac/:code`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Số lớn (`3,200 / 11,904 kWh`) không vỡ dòng ở M, S. Thanh tiến độ không quá 100%. Trên 960px có cột phải: giá ba khung giờ của trụ (khung đang áp dụng tô sáng) và các bước sạc (bước hiện tại tô sáng); màn nhỏ hơn thì hai thẻ này nằm dưới thẻ chính |
| Typography & Copy | Câu theo `endReason` khớp `LUONG_NGHIEP_VU.md` mục 5, 6 |
| Interactive & States | Đủ các thẻ ở bảng dưới. "Bắt đầu sạc" khoá khi: cổng bảo trì, mất kết nối, lỗi, đang có phiên, người khác giữ, số tiền < 1.000đ, số dư < 20.000đ |
| Forms & Validation | Mở trang: ô điền sẵn mức nhỏ hơn giữa số dư và `defaultAmountLimit`; sạc xong bấm "Xong" thì điền lại theo số dư mới (R12). Ô nhập chỉ hiện khi bấm "Khác" hoặc số điền sẵn không trùng nút nhanh; số tự chấm hàng nghìn khi gõ, `162.500` là 162500 (R13). Trống: nút "Bắt đầu sạc" khoá, chưa báo lỗi. `999`: "Tối thiểu 1.000đ" gắn đúng ô (`aria-invalid`, `aria-describedby`). Lớn hơn số dư: "Số dư chỉ đủ …, trụ sẽ dừng ở mức này" và vẫn bấm được. Nút nhanh đổi `aria-pressed` |
| Data & Network | Mã sai: "Không tìm thấy mã cổng ABC." + "Nhập lại mã". `/config` lỗi: dùng số mặc định, trang vẫn chạy. Mất WebSocket lúc `starting` hoặc chờ dừng: hỏi `GET /sessions/:id` mỗi 5 giây |
| Navigation | `/sac/st01-1` chữ thường vẫn chạy. F5 lúc đang sạc: hiện lại đúng phiên. Đang có phiên ở trụ khác: "Bạn đang có phiên ở trụ …" + link |
| Accessibility | Bắt đầu và dừng được bằng bàn phím. Đếm ngược mỗi giây có `aria-live="off"`, trình đọc màn hình không đọc lại từng giây; lúc hết giờ chuyển sang tính phí thì vẫn đọc (Q30) |

| Trạng thái phiên | Chữ phải thấy |
|---|---|
| `starting` | Đang khởi động trụ… / Hãy cắm súng nếu chưa cắm / nút "Dừng" |
| `charging` | Tạm tính …đ / …đ, nút "Dừng" (có hỏi lại) |
| `charging` + `stopRequestedAt` | Nút "Đang dừng…" bị khoá |
| `finished`, còn ân hạn | Đã dừng sạc / Đã trừ … / Sau mm:ss sẽ tính phí chiếm chỗ 1.000đ/phút |
| `finished`, quá 15 phút | Đang tính phí chiếm chỗ: … (tối đa 100.000đ) |
| `finished`, `staff_stop` hoặc lý do không tính phí | Không tính phí chiếm chỗ |
| `cancelled` | Chưa sạc được / lý do / Không trừ tiền. / "Thử lại", "Chọn trụ khác" |
| `closed` | Hoàn tất / Điện năng / Tiền điện / Phí chiếm chỗ (chỉ khi > 0) / Tổng / "Xong", "Xem lịch sử" |

Lỗi khi bấm "Bắt đầu sạc":

| Code | Câu phải hiện |
|---|---|
| `PORT_UNAVAILABLE` | Trụ đang bận hoặc tạm ngưng, hãy chọn trụ khác |
| `PORT_RESERVED` | Trụ đang được người khác giữ, hãy chọn trụ khác |
| `STATION_NOT_OPERATIONAL` | Trạm đã ngừng hoạt động |
| `SESSION_ACTION_NOT_ALLOWED` | Bạn đang có phiên sạc khác |
| `INSUFFICIENT_BALANCE` | Số dư dưới 20.000đ / Cần nạp ít nhất … / link `/vi?amount=<minTopup>&from=/sac/<mã>` |
| Lỗi khác, 500 | Không bắt đầu được, hãy thử lại |

#### S09 — Ví `/vi`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Số dư âm và số dư 10.000.000đ không vỡ khung. M: ẩn cột Thời gian, đưa xuống dòng phụ |
| Typography & Copy | Loại giao dịch: Nạp ví, Tiền điện, Phí chiếm chỗ, Điều chỉnh. Cộng là `+`, trừ là `−` |
| Interactive & States | Nút nhanh ngoài khoảng cho phép thì không hiện. `maxTopup < minTopup`: "Số dư đã gần mức tối đa 10.000.000đ, chưa nạp thêm được", không có form. Rỗng: "Chưa có giao dịch" |
| Forms & Validation | `?amount=` hợp lệ thì điền sẵn, không thì điền mức tối thiểu. Ngoài khoảng: nút "Nạp" khoá |
| Data & Network | 409 `PAYMENT_IN_PROGRESS`: "Bạn có giao dịch nạp chưa xong" + "Tiếp tục thanh toán". `wallet:update` đổi số dư và thêm dòng giao dịch, không cần F5 |
| Navigation | Back từ trang VNPay về: nút "Nạp" phải bấm lại được |
| Accessibility | Theo mục 2.1 |

#### S10 — Lịch sử `/lich-su`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Nhóm "Đang diễn ra" đứng đầu, sau đó "Tháng M/YYYY" mới nhất trước. Phiên huỷ làm mờ. M: ẩn cột Ngày, Điện |
| Typography & Copy | Phiên huỷ: "Không trừ tiền" và lý do + "không trừ tiền" |
| Interactive & States | Bấm dòng hoặc nút `Phiên #<id>` đều mở/đóng, không bị mở rồi đóng ngay. Mở được nhiều dòng cùng lúc. "Xem chi tiết" mở thêm. Rỗng: "Chưa có phiên sạc nào" + "Nhập mã cổng". Ô tìm kiếm không cần dấu, lọc ngay khi gõ; "Bộ lọc" (trạng thái, từ ngày, đến ngày) chỉ có tác dụng khi bấm "Áp dụng", nút ghi số điều kiện đang lọc. Phiên đang diễn ra không bị lọc. Không khớp: "Không có phiên nào khớp." + "Xoá tìm kiếm và bộ lọc" |
| Data & Network | Tổng tiền = Tiền điện + Phí chiếm chỗ. Phiên qua 2 khung giờ: có từng dòng "Giờ …" và cộng lại đúng Tiền điện |
| Navigation | Link mã cổng ở phiên đang diễn ra mở `/sac/<mã>` |
| Accessibility | `aria-expanded` đổi theo trạng thái |

#### S11 — Tìm trạm `/stations`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | D, L: panel phải 440px. T: panel `min(420px, 52vw)`. M: tấm kéo 3 nấc từ đáy. Nút "Hỏi trợ lý", chú thích, nút phóng to không đè nhau. Ghi nguồn OpenStreetMap luôn thấy |
| Typography & Copy | Trạng thái cổng: Đang trống, Đang sạc, Đang giữ chỗ, Đã cắm súng, Chờ rút súng, Bảo trì, Mất kết nối, Lỗi thiết bị |
| Interactive & States | Lọc "Còn trống", "Gần tôi", "Tất cả". Bấm ghim và bấm dòng danh sách ra cùng một trạm. M: kéo tay cầm lên/xuống, chạm để đổi nấc, nút "Bản đồ"/"Danh sách". Nhãn "Live" chỉ hiện khi có `port:update` trong 30 giây |
| Forms & Validation | Giữ trụ: "Giữ 30 phút" → "Bạn đang giữ, đến hh:mm" + "Huỷ giữ". Đang giữ một trụ thì nút "Giữ" ở mọi cổng khác ẩn. Lỗi: `BOOKING_CONFLICT`, `BOOKING_LIMIT_REACHED`, `INSUFFICIENT_BALANCE` (kèm link "Nạp tiền") |
| Data & Network | `/stations` lỗi: "Thử lại". `/stations/:id` lỗi: panel vẫn hiện dữ liệu cũ + cảnh báo. Từ chối quyền vị trí: "Chưa lấy được vị trí…". Không có trạm: "Chưa có trạm sạc nào đang hoạt động." |
| Navigation | "Danh sách" và nút Back đều quay lại danh sách, đúng dòng trạm vừa xem (Q18). Trạm đang chọn không nằm trên URL; F5 thì vẫn mở trạm đó |
| Accessibility | Mở trạm bằng Enter: focus vào khung chi tiết, tên trạm là `h1`; về danh sách thì focus về đúng dòng trạm (Q17). Tay cầm đổi nấc bằng Enter/Space. Ghim bản đồ Tab tới được |
| Theo vai trò | owner, admin: không có nút Sạc/Giữ, có câu "Tài khoản quản lý/quản trị chỉ xem trạng thái trạm và cổng." admin: thêm nút "Hiện vùng trống" |

#### S12 — Vận hành trạm `/station-dashboard`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | M: ô chọn trạm với tên dài không rộng hơn màn (Q01); 4 ô số liệu xếp 2×2; bảng sự cố không cuộn ngang, cổng, giờ, chi tiết, trạng thái nằm ở dòng phụ dưới tên sự cố (R08, R09) |
| Typography & Copy | Lý do viết cho nhân viên: "Khách dừng", không phải "Bạn dừng". Khu "Phiên cần kiểm tra" có câu hướng dẫn; khi phiên đang sạc thì thêm một câu, admin và owner khác nhau |
| Interactive & States | Có phiên chưa kết thúc mà "Cần kiểm tra" thì khu "Phiên cần kiểm tra" đứng trước ô số liệu, phiên đó không hiện lại ở "Phiên sạc" (R08); kết quả của nút bấm trong khu này hiện ngay dưới khu. Đổi trạm: "Phiên sạc" ghi "Đang tải…" và ba ô số liệu theo phiên ghi "—" tới khi có dữ liệu trạm mới; tải lỗi thì ghi "Chưa tải được phiên sạc của trạm này." (Q39). "Dừng phiên" xong thành "Đang dừng…". Mất WebSocket: nhãn "Cập nhật trực tiếp" đổi thành "Dữ liệu lúc HH:MM", nối lại thì đổi về. Sự cố: "Chưa đóng"/"Đã đóng". Không có trạm: "Bạn chưa được phân công quản lý trạm nào…". Ô chọn trạm: mở ra có ô tìm và 10 trạm đầu, "Xem thêm" ra 10 trạm nữa; Enter chọn trạm đầu tiên khớp, Esc hoặc bấm ra ngoài thì đóng. Phiên đã kết thúc: hiện 10, có "Xem thêm", tìm kiếm và "Bộ lọc" (cổng, trạng thái, ngày) tìm trong mọi phiên của trạm; đổi trạm thì bỏ lọc |
| Forms & Validation | Đổi trạm khi form "Đóng sự cố" hoặc "Đóng tay" đang mở: form phải đóng. Hai form này mở ra thì focus ở ô đầu, lỗi khi gửi hiện ngay trong form (Q40); "Thôi" chỉ đóng form đang bấm và trả focus về nút đã mở nó. Ghi chú toàn dấu cách: "Hãy nhập ghi chú". "Đóng tay" chỉ admin thấy, khi phiên đang sạc và cổng offline hoặc "Cần kiểm tra"; số kWh ngoài khoảng thì báo kèm khoảng được phép (Q41) |
| Data & Network | "Doanh thu hôm nay", "Phiên sạc hôm nay" khớp `/reports` cùng ngày, cùng trạm. owner thấy thêm "Bạn được nhận hôm nay" (`partnerShare`) và tiền nhận trên mỗi kWh ở từng cổng; admin không thấy. `port:update`, `session:update` đổi thẻ không cần F5 |
| Navigation | Trạm đang chọn không giữ khi F5 |
| Accessibility | Hộp xác nhận là `window.confirm` (mục 2.3) |

#### S13 — Tài khoản `/admin/users`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | M: bảng không cuộn ngang; email, trạng thái, vai trò nằm ở dòng phụ dưới tên (R09) |
| Interactive & States | Lọc Quản lý trạm / Tài xế / Tất cả, mặc định Quản lý trạm. Ô tìm theo tên, email (không cần dấu) tìm trong mục đang chọn. Dòng admin và dòng của chính mình không có nút Khoá |
| Forms & Validation | Tạo xong form trống lại, hiện "Đã tạo tài khoản quản lý …". Email trùng: "Email đã được sử dụng", form giữ dữ liệu |
| Data & Network | Khoá quản lý đang giữ trạm: "Quản lý đang phụ trách trạm, hãy phân công trạm cho người khác trước", hiện trong thẻ danh sách. `/users` lỗi: câu lỗi + "Thử lại", không ghi "Chưa có tài khoản nào." (Q16) |
| Nhóm khác | Theo mục 2.1 |

#### S14 — Trạm & cổng `/admin/stations`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | T, M (≤ 1024px): bảng giá và form tạo trạm gập sẵn, mở trang là thấy "Danh sách trạm" (R11); D, L mở sẵn. M: bảng giá cuộn ngang trong khung. Bản in QR (giả lập `media: print`): chỉ còn lưới mã QR, không có thanh điều hướng và nút |
| Interactive & States | Hiện 10 trạm đầu, "Xem thêm" ra 10 trạm nữa; ô tìm kiếm vẫn tìm trong mọi trạm; trạm vừa tạo hoặc vừa sửa luôn hiện. Mỗi lần mở 1 trạm. Tìm không dấu: gõ `binh` ra "Bình". Không khớp: `Không có trạm nào khớp "…"` + "Xoá tìm kiếm". Câu báo của từng trạm (đã lưu, đã tạo, đã giao, đã ngừng, lỗi) hiện trong chi tiết của trạm đó; lúc có kết quả mà dòng đã gập hoặc không còn khớp ô tìm kiếm thì câu báo hiện ở đầu "Danh sách trạm" |
| Forms & Validation | Tạo trạm: bắt buộc tên, mã, toạ độ; 1–10 cổng; chia đối tác 0–50. Mã chữ thường: "Mã trạm chỉ gồm chữ in hoa, số và dấu gạch dưới". Mã trùng: "code trạm đã tồn tại" `[NEEDS_CONFIRMATION]` câu có chữ Anh. Công suất 0: "Công suất phải lớn hơn 0 và không quá 360 kW". Bậc giá để trống: "Hãy nhập đủ công suất và giá của từng bậc" |
| Data & Network | Giá dưới giá sàn: câu lỗi nêu bậc hoặc trạm, khung giờ, giá tối thiểu; **bảng giá trên server không đổi** (F5 kiểm). Ngừng trạm còn phiên: "Trạm còn phiên đang sạc hoặc lượt giữ trụ…". Bảng giá tải lỗi: chỉ có câu lỗi và "Thử lại", không có "Thêm bậc", "Lưu bảng giá" (Q32) |
| Navigation | Link trong mã QR là `<origin>/sac/<mã cổng>`, quét ra mở đúng trang |
| Accessibility | Bấm "Sửa trạm", "In mã QR" ở cuối danh sách: form, khung QR vào tầm nhìn và nhận focus; "Đóng" khung QR thì focus về nút "In mã QR"; lưu xong thì về đúng trạm vừa sửa (Q15) |

#### S15 — Báo cáo `/reports`

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Biểu đồ 24 cột không vỡ ở M. Số tiền tới hàng tỉ không tràn ô. Trong một bảng, thanh dài gấp đôi nghĩa là số gấp đôi (Q33). M: kWh, phần đối tác, phần công ty ở dòng phụ dưới tên trạm |
| Interactive & States | Mỗi bảng theo trạm hiện 10 trạm đầu, trên 10 thì có "Xem tất cả … trạm" / "Thu gọn" (R07). Rỗng: "Chưa có phiên sạc nào trong khoảng này.", "Chưa có doanh thu.", "Chưa có lượt sạc.". "Xuất file Excel" tải `bao-cao-sacdau_<từ>_<đến>.xlsx` theo khoảng ngày đang xem, đủ mọi trạm kể cả khi bảng đang thu gọn |
| Forms & Validation | Từ ngày > Đến ngày: "Ngày bắt đầu phải trước ngày kết thúc.", không gửi request |
| Data & Network | Doanh thu = Phần đối tác + Phần công ty. Tổng các trạm = tổng chung (bấm "Xem tất cả" rồi mới cộng). owner không thấy "Tiền nạp ví"; ô đầu và bảng theo trạm là "Bạn được nhận" (`partnerShare`), kèm mức chia hiện tại; mọi phiên có mức chia 0% thì ghi rõ vì sao 0đ. Mặc định 30 ngày gần nhất |
| Nhóm khác | Theo mục 2.1 |

#### S16 — Trợ lý

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | Mở ở cả 4 viewport: khung không tràn, không che nút "Đóng trợ lý" |
| Interactive & States | "Đang tra cứu" ít nhất 1,1 giây. Bấm mọi câu gợi ý hiện ra (lúc mở có 5 câu, sau mỗi câu trả lời có tối đa 3 câu), câu nào cũng có trả lời. "Trạm nào còn trống?" khớp số cổng trống trên bản đồ. "giá vàng hôm nay" bị từ chối. Tối đa 40 tin |
| Data & Network | `/stations` lỗi: "Mình chưa lấy được dữ liệu (…)" |
| Navigation | Đổi trang giữa `/stations` và `/driver-dashboard` còn lịch sử. Đăng xuất thì mất lịch sử |
| Accessibility | Mở: focus vào ô nhập. Esc hoặc nút đóng: focus về nút "Hỏi trợ lý". Khung này không khoá trang nên không cần giữ focus |

**Phần này sắp đổi.** Nhánh `feature/tro-ly-ai` đang thêm trợ lý AI: câu mà bộ luật không trả lời được sẽ gọi `POST /assistant/chat`. Tối 23/12/2026 cả backend lẫn giao diện của phần này đang viết dở, chưa commit, nên file này mô tả trợ lý bản cũ. Trước khi test, tìm `/assistant/chat` trong `frontend/src`. Đã có thì đọc `docs/LUONG_NGHIEP_VU.md` mục 13, `docs/contracts.md` mục Trợ lý AI và kiểm thêm: 429 (10 câu/phút, 50 câu/ngày), 503 `ASSISTANT_UNAVAILABLE` thì bộ luật trả lời thay và có báo, khung chat ghi rõ câu trả lời do AI tạo. Chỉ dùng MOCK để thử 429 và 503.

#### S17 — Thanh điều hướng

| Nhóm | Kiểm |
|---|---|
| Layout & Visual | ≤ 960px gọn thành nút "Menu"/"Đóng menu". Tên người dùng 100 ký tự ở L, vai trò admin (nhiều link nhất) |
| Interactive & States | Trang đang mở có `aria-current="page"`. Chọn link thì menu đóng |
| Navigation | driver: Trang của tôi, Tìm trạm, Sạc, Ví, Lịch sử. owner: Bản đồ trạm, Quản lý trạm, Báo cáo. admin: Bản đồ trạm, Vận hành trạm, Trạm & cổng, Tài khoản, Báo cáo |
| Accessibility | `aria-expanded` đúng. Esc đóng menu và trả focus về nút "Menu" (Q21) |

### 2.3 Hộp thoại

App có **một** hộp thoại tự vẽ (S01 "Cần đăng nhập") và **năm** hộp `window.confirm` của trình duyệt. Công cụ test phải đăng ký xử lý `dialog` trước khi bấm, không thì trang đứng.

| Trang | Nút | Câu bắt đầu bằng |
|---|---|---|
| `/sac/:code` | Dừng, khi đang sạc | Dừng sạc? … |
| `/station-dashboard` | Bật bảo trì | Bật bảo trì Cổng … |
| `/station-dashboard` | Dừng phiên | Dừng phiên #… |
| `/admin/users` | Khoá | Khoá tài khoản … |
| `/admin/stations` | Ngừng trạm | Ngừng hoạt động … |

Với mỗi nút: bấm Huỷ thì **không** có request nào; bấm OK thì đúng 1 request. "Tắt bảo trì" và "Mở khoá" không hỏi lại. Tài xế bấm "Dừng" lúc trụ còn đang khởi động cũng không hỏi lại.

## 3. Kịch bản E2E

Chạy theo thứ tự. Kịch bản nào cũng kèm 3 kiểm tra cuối: không có `pageerror`, console sạch theo mục 1.8, không có request ghi nào bị lặp.

Viewport: chạy đủ ở D và M. Bước chỉ kiểm hiển thị thì thêm L và T.

### E01 — Khách xem trang chủ (MOCK hoặc REAL)

- **Given** chưa đăng nhập, mở `/`.
- **When** chờ 5 giây; bấm "Bản đồ trạm" (D, L); lọc "Còn trống"; bấm "Bắt đầu với tài khoản tài xế"; Tab 4 lần; Esc.
- **Then**
  - DOM: khối `#ban-do` vào tầm nhìn; hộp `role="dialog"` "Cần đăng nhập" mở, focus ở "Đăng nhập", Tab không ra ngoài, Esc đóng và focus về nút đã bấm.
  - Network: có `GET /stations`; đổi bộ lọc không gửi thêm request.

### E02 — Quét QR khi chưa đăng nhập (REAL)

- **Given** chưa đăng nhập.
- **When** mở `/sac/ST01-1`; điền `#email`, `#password` của driver; bấm "Đăng nhập".
- **Then**
  - DOM: URL thành `/login`, sau khoảng 1,6 giây về `/sac/ST01-1`, `h1` là tên trạm.
  - Network: đúng 1 `POST /auth/login` trả 200, body **không** chứa token.
- Lưu storage state của driver tại đây.

### E03 — Đăng nhập sai và phân quyền (REAL, tốn 3 lượt đăng nhập)

- **Given** chưa đăng nhập.
- **When** đăng nhập sai mật khẩu 1 lần; rồi đăng nhập owner và admin, mỗi vai trò 1 lần, lưu storage state.
- **Then**
  - DOM: "Email hoặc mật khẩu không đúng" trong `role="alert"`, email còn nguyên. owner về `/station-dashboard`, admin về `/reports`.
  - Với từng storage state, mở mọi route ở bảng 1.6: đúng cột vai trò; bị chặn thì URL là `/`, không thoáng thấy nội dung trang cấm.

### E04 — Đăng ký tài xế (REAL 1 lần, phần lỗi dùng MOCK)

- **Given** chưa đăng nhập, mở `/register`.
- **When** thử lần lượt các dòng của bảng câu lỗi ở S03; rồi đăng ký `UIT Tài xế` / `uit+<số>@sacdau.test`.
- **Then**
  - DOM: đúng câu lỗi, đúng ô được focus; thành công thì về `/driver-dashboard` với thẻ "Số dư thấp: 0đ".
  - Network: lỗi phía client không gửi request; thành công có 1 `POST /auth/register` trả 201 hoặc 200.

### E05 — Tìm trạm và giữ trụ (REAL, cần `fake-station` ST01 và số dư ≥ 20.000đ)

- **Given** driver, ST01 online, cổng 1 trống. Số dư chưa đủ thì chạy E07 trước.
- **When** mở `/stations`; bấm "Gần tôi"; mở trạm của ST01; ở `ST01-1` bấm "Giữ 30 phút"; mở `/driver-dashboard`; bấm "Huỷ giữ trụ".
- **Then**
  - DOM: danh sách xếp gần trước, có "cách … km" trong tên nút; cổng hiện "Bạn đang giữ, đến hh:mm" và **vẫn** có "Sạc tại cổng này"; trang tài xế hiện "đang giữ cho bạn" và đếm ngược; huỷ xong thẻ về trạng thái khác.
  - Network: `POST /bookings` 201; `PATCH /bookings/:id/cancel` 200.
  - Mở thêm một trình duyệt với tài khoản `UIT`: cổng đó hiện "Đang giữ chỗ", không có nút sạc.
- **Lưu ý:** tự huỷ vẫn cộng số phút đã giữ vào hạn mức 90 phút/24 giờ. Huỷ sớm.

### E06 — Form sạc (MOCK)

- **Given** driver, số dư 80.000đ, cổng 22 kW giá 4.200đ.
- **When** mở `/sac/ST01-1`; thử số tiền trống, `999`, `1000.5`, `50000`, `200000`.
- **Then**
  - DOM: đúng các câu ở S08. `50000` ra "≈ 11,904 kWh, khoảng 33 phút"; `200000` ra "Số dư chỉ đủ 80.000đ…" và ước tính theo 80.000đ.
  - Network: không `POST /sessions` nào khi số tiền sai.
  - Lặp lại với 6 mã lỗi ở bảng S08 bằng cách mock `POST /sessions`.

### E07 — Nạp ví (REAL, không vào VNPay thật)

- **Given** driver ở `/vi?from=/sac/ST01-1`. Chặn mọi request tới `sandbox.vnpayment.vn`.
- **When** nhập `50000`, bấm đúp "Nạp"; lấy `vnp_TxnRef` trong `paymentUrl` mà `POST /wallet/topup` trả về; **cùng tab** mở `/payment-result?status=success&txnRef=<vnp_TxnRef>`; chờ 5 giây; chạy `fake-ipn` với mã đó.
- **Then**
  - DOM: trước IPN là "Đang chờ VNPay xác nhận…"; sau IPN là "Nạp tiền thành công" + "Số dư hiện tại: …"; nút "Quay lại trang sạc" về `/sac/ST01-1`; `/vi` có dòng "Nạp ví +50.000đ" và số dư tăng **đúng một lần**.
  - Network: đúng 1 `POST /wallet/topup`; `GET /payments/:id` lặp khoảng 2 giây một lần, dừng khi thành công.
- **Biến thể:** tạo giao dịch rồi không trả, về `/vi` bấm "Nạp" lần nữa → "Bạn có giao dịch nạp chưa xong" + "Tiếp tục thanh toán". Giao dịch treo hết hạn sau 15 phút.
- Trả qua VNPay sandbox thật chỉ khi người giao việc yêu cầu; thẻ test ở `docs/VNPAY_TEST.md`.

### E08 — Sạc trọn một phiên (REAL, cần `fake-station` ST01)

- **Given** driver, số dư ≥ 20.000đ, `fake-station` đang chạy, đã gõ `plug 1`. Ghi lại số dư.
- **When** mở `/sac/ST01-1`, nhập `2000`, bấm "Bắt đầu sạc"; F5 giữa chừng; mở thêm `/driver-dashboard` và `/lich-su` ở tab khác; chờ tự dừng (khoảng 1–2 phút); gõ `unplug 1`.
- **Then**
  - DOM: "Đang khởi động trụ…" → số kWh tăng dần → F5 vẫn đúng phiên → "Đã sạc đủ mức bạn chọn" → "Hoàn tất". Tab khác tự đổi, không cần F5.
  - Số liệu: số tiền "Tổng" ở trang sạc = dòng mới ở `/lich-su` = mức trừ ở `/vi`, và không quá 2.000đ.
  - Network: đúng 1 `POST /sessions` 201; WebSocket nhận `session:update` và `wallet:update`.
- **Biến thể:** bấm "Dừng" khi đang sạc → hộp hỏi lại → Huỷ thì vẫn sạc; bấm lại → OK → "Bạn đã dừng sạc", có đếm ngược ân hạn 15 phút. Gõ `fault 1` khi đang sạc → "Trụ gặp lỗi nên đã dừng, bạn chỉ trả phần điện đã sạc". Gõ `fault 1` lần nữa để hết lỗi.

### E09 — Phiên không bắt đầu được (REAL hoặc MOCK)

- **Given** driver, ST01 online, **chưa** cắm súng.
- **When** bấm "Bắt đầu sạc", không cắm, chờ 2 phút.
- **Then**
  - DOM: "Chưa sạc được" / "Bạn chưa cắm súng trong 2 phút nên phiên đã huỷ" / "Không trừ tiền."; "Thử lại" về form; `/lich-su` có dòng mờ kèm lý do.
  - Số dư không đổi.
- `no_response`, `start_rejected`: dùng MOCK, cho `GET /sessions/:id` trả `cancelled` ở lần hỏi sau.

### E10 — Lịch sử (MOCK)

- **Given** driver có: 1 phiên đang sạc, 2 phiên xong khác tháng, 1 phiên có phí chiếm chỗ, 1 phiên qua 2 khung giờ, 1 phiên huỷ.
- **When** mở `/lich-su`, mở từng dòng bằng chuột rồi bằng bàn phím.
- **Then** DOM: đúng nhóm, đúng thứ tự; phiên 2 khung có đủ dòng "Giờ bình thường", "Giờ cao điểm" cộng lại bằng "Tiền điện"; phiên huỷ không có dòng tiền.

### E11 — Vận hành trạm (REAL với admin ở ST01; phần nhiều trạng thái dùng MOCK)

- **Given** admin ở `/station-dashboard`, chọn trạm ST01. Driver đang sạc ở `ST01-1` (trình duyệt khác).
- **When** bấm "Dừng phiên" → Huỷ; bấm lại → OK; rút súng; bấm "Bật bảo trì" cổng 2 → OK; rồi "Tắt bảo trì".
- **Then**
  - DOM: Huỷ thì không đổi gì. OK thì "Đang dừng…" rồi chuyển xuống danh sách đã kết thúc. Bên driver thấy "Trạm đã dừng phiên sạc" và "Không tính phí chiếm chỗ". Cổng bảo trì hiện "Bảo trì" ở cả `/stations` và `/sac/ST01-2`, nút sạc khoá.
  - Network: `POST /sessions/:id/stop` 202; `PATCH /ports/:id/service` 200 hai lần.

### E12 — Sự cố và cảnh báo (REAL, `fake-station` ST01)

- **Given** admin đang mở `/station-dashboard` ở ST01.
- **When** gõ `temp 65`, chờ 10 giây; gõ `temp 30`; bấm "Đóng sự cố", gửi ghi chú toàn dấu cách, rồi ghi chú thật.
- **Then** DOM: khối "Cảnh báo" có dòng mới; bảng "Sự cố" có "Quá nhiệt", "Đang xảy ra" → "Đã phục hồi, chờ đóng" (có thể cần đổi tab để tải lại); ghi chú trống báo "Hãy nhập ghi chú"; đóng xong thấy ở tab "Đã đóng".

### E13 — Quản lý tài khoản (REAL, chỉ trên dữ liệu `UIT`)

- **Given** admin ở `/admin/users`.
- **When** tạo quản lý `UIT Quản lý`; tạo lại cùng email; lọc "Tài xế", khoá tài khoản `UIT Tài xế` của E04; mở khoá lại.
- **Then** DOM: báo tạo thành công, form trống; lần hai báo "Email đã được sử dụng"; khoá xong nhãn "Đã khoá", nút "Mở khoá". Network: mỗi thao tác 1 request.

### E14 — Trạm, bảng giá, QR (REAL, chỉ trên dữ liệu `UIT`)

- **Given** admin ở `/admin/stations`. Ở M mở thẻ "Bảng giá theo công suất" và "Tạo trạm mới" trước, vì hai thẻ này gập sẵn. Chép lại toàn bộ bảng giá.
- **When** đổi giá thấp điểm bậc đầu thành `100`, lưu; F5; tạo trạm `UIT Trạm thử` mã `uit1` rồi `UIT1` với 2 cổng; phân công `UIT Quản lý`; sửa công suất cổng 1 thành `0` rồi `60`; mở "In mã QR"; "Ngừng trạm".
- **Then**
  - DOM: giá `100` bị từ chối kèm giá tối thiểu, F5 thấy giá cũ; mã chữ thường bị từ chối, form giữ dữ liệu; tạo xong trạm tự mở; mã QR giải ra `<origin>/sac/UIT1-1`; ngừng xong trạm biến mất khỏi `/stations`.
  - Network: `PUT /price-tiers` 400; `POST /stations` 400 rồi 201.
- **Dọn:** trạm đã ngừng không bật lại được từ giao diện, chỉ tạo đúng 1 trạm. Xác nhận bảng giá giống lúc đầu.

### E15 — Báo cáo (REAL xem số, MOCK thử lỗi)

- **Given** admin, rồi owner, ở `/reports`.
- **When** chọn khoảng có dữ liệu; chọn Từ > Đến; chọn khoảng rỗng; MOCK: trả 500 rồi trả 200, bấm lại "Xem báo cáo".
- **Then** DOM: đúng các mục ở S15; sau lỗi phải tải lại được mà không cần F5 hay đổi ngày (Q07); số đang hiện luôn khớp khoảng ngày đang ghi (Q08).

### E16 — Chịu lỗi mạng (MOCK)

Với từng trang, mock lần lượt: `400`, `401` (cả refresh cũng 401), `403`, `404`, `500`, `502` trả HTML, mất mạng, chậm 5 giây, `data: []`, `data: null`.

| Trang | Request chính | Hành vi hiện tại khi 500 |
|---|---|---|
| `/driver-dashboard` | `/sessions/me`, `/wallet` | "Không tải được dữ liệu" + "Thử lại" |
| `/sac/:code` | `/ports/by-code/:code`, `/wallet`, `/sessions/me` | như trên |
| `/vi` | `/wallet` | như trên |
| `/lich-su` | `/sessions/me` | Câu lỗi + "Thử lại" |
| `/stations` | `/stations` | Câu lỗi + "Thử lại" |
| `/station-dashboard` | `/stations/managed`, `/stations/:id/sessions`, `/incidents` | Câu lỗi và "Thử lại" (Q36). Lần tải lại ngầm được thì câu lỗi tự mất (Q44) |
| `/admin/users` | `/users` | Câu lỗi + "Thử lại" |
| `/admin/stations` | `/stations/managed`, `/users`, `/price-tiers` | Câu lỗi + "Thử lại"; bảng giá lỗi thì báo riêng trong thẻ của nó, danh sách trạm vẫn dùng được |
| `/reports` | `/reports/revenue`, `/reports/usage` | Câu lỗi, không còn số cũ của khoảng ngày khác. Bấm "Xem báo cáo" để tải lại |

**Then** không trang nào trắng, thanh điều hướng luôn dùng được, "Thử lại" khôi phục trang về trạng thái như mới mở.

### E17 — Phiên đăng nhập hết hạn (MOCK)

- **Given** driver đang ở `/driver-dashboard`.
- **When** (a) một API trả 401 một lần, `/auth/refresh` trả 200; (b) mọi API và `/auth/refresh` trả 401, rồi bấm "Lịch sử".
- **Then**
  - (a) người dùng không thấy gì, request được gửi lại đúng 1 lần, ba request cùng gặp 401 chỉ gọi refresh 1 lần.
  - (b) phải có đường rõ ràng để đăng nhập lại. Hiện tại: Q02.

### E18 — Chỉ dùng bàn phím (MOCK)

- **Given** driver, D. Không dùng chuột.
- **When** đăng nhập → `/stations` → lọc → mở trạm → "Sạc tại cổng này" → nhập tiền → "Bắt đầu sạc" → "Dừng" → OK ở hộp hỏi lại → "Đăng xuất". Làm lại ở M, qua nút "Menu".
- **Then** làm được hết; luôn thấy đang đứng ở đâu; sau mỗi lần đổi nội dung, focus không rơi về đầu trang.

### E19 — Trợ lý (REAL hoặc MOCK)

- **Given** driver ở `/stations`.
- **When** mở "Hỏi trợ lý"; bấm từng gợi ý; hỏi "Trạm nào còn trống?", "giá vàng hôm nay"; đổi sang `/driver-dashboard`; Esc; đăng xuất.
- **Then** đúng các mục ở S16; đăng xuất xong `sessionStorage['sacdau.assistant']` không còn.

### E20 — Đăng xuất (REAL, chạy cuối)

- **Given** driver ở `/vi`.
- **When** bấm "Đăng xuất"; bấm Back; đăng nhập owner bằng form.
- **Then** URL `/login`; Back không hiện lại dữ liệu ví; owner về `/station-dashboard`, không bị đưa vào `/vi`. Network: `POST /auth/logout` 200.

## 4. Điều đã thấy trước

### 4.1 Lỗi hành vi và hiển thị

Kiểm lại từng dòng rồi mới ghi thành bug. Mức độ là gợi ý. Dòng nào đã hết thì ghi "không còn".

**Đã sửa, đã vào `main`:** Q02, Q03, Q04 (PR #73); Q05, Q06, Q07, Q08 (PR #74); Q09, Q10, Q14, Q17, Q18, Q19, Q22, Q26, Q30 (PR #76); Q01, Q11, Q12, Q13, Q15, Q16, Q21, Q23, Q24, Q27, Q28, Q31, Q32, Q33, Q39, Q40 (PR #78); Q41 (PR #80).

**Đã sửa 29/12, trên nhánh `feature/sua-loi-nho`:** Q34, Q35, Q36, Q37, Q38, Q42, Q43, Q44.

**Không còn:** Q20, kiểm lại 23/12.

| Mã | Màn hình | Hiện tượng | Nguồn | Gợi ý |
|---|---|---|---|---|
| Q01 | S12, M | Tên trạm khoảng 70 ký tự làm ô "Trạm" rộng tới 567px trên màn 390px, mất mép phải và mũi tên. Với tên dài nhất trong DB dev (29 ký tự) thì **không** tràn: ô nằm ở 20–319px | Đã chạy | Minor |
| Q02 | mọi trang cần đăng nhập | Phiên hết hạn hoặc tài khoản bị khoá: trang hiện "Token không hợp lệ hoặc đã hết hạn" + "Thử lại" vô ích, thanh trên vẫn hiện tên người dùng, không đưa về `/login` | Đã chạy | Major |
| Q03 | S10 (S08 `closed`: đọc code) | Phiên thiếu `energyBands`: mở chi tiết là **trắng cả app**. Trang của tài xế không bọc `PageErrorBoundary`. Contract nói field này luôn có, nên chỉ xảy ra khi API trả sai | Đã chạy | Minor; gặp với dữ liệu thật thì Blocker |
| Q04 | S01 | Trạm đầu danh sách có 0 cổng: trang chủ trắng. Backend bắt buộc ≥ 1 cổng | Đã chạy | Minor |
| Q05 | S01 | Hộp "Cần đăng nhập" có `aria-modal="true"` nhưng Tab đi thẳng ra link dưới nền | Đã chạy | Major |
| Q06 | S12 | Mất WebSocket vẫn ghi "Cập nhật trực tiếp" với chấm nhấp nháy. `/stations` thì có đổi nhãn | Đã chạy | Major |
| Q07 | S15 | Bấm "Xem báo cáo" mà chưa đổi ngày: không gửi request. Tải lần đầu bị lỗi thì không thử lại được nếu không F5 hoặc đổi ngày | Đã chạy | Major |
| Q08 | S15 | Tải khoảng ngày mới bị lỗi: số của khoảng cũ còn đó nhưng nhãn ghi khoảng mới | Đã chạy | Major |
| Q09 | S09 | Tải ví lỗi rồi bấm "Thử lại": ô số tiền trống, nút "Nạp" khoá, không điền mức tối thiểu như lúc mở mới | Đã chạy | Minor |
| Q10 | S09 | `wallet:update` đổi số dư nhưng dòng "Từ … đến …" giữ mức cũ. Ví −30.000đ vẫn ghi từ 20.000đ, đúng phải 50.000đ | Đã chạy | Minor |
| Q11 | S01, ≤ 760px | Header chỉ còn "Đăng ký", mất link "Đăng nhập" và menu; phải cuộn xuống cuối trang mới thấy | Đã chạy | Minor |
| Q12 | S01, M | Thẻ "Cổng sạc lúc này" thu nhỏ còn khoảng 117px, chữ không đọc được, nút cổng 13×13px, mép thẻ chạm tiêu đề | Đã chạy | Minor |
| Q13 | S01 | Tài xế bấm "Vào trang quản lý": vẫn ở `/`, không có thông báo. Chiều ngược lại với owner tương tự (đọc code) | Đã chạy | Minor |
| Q14 | S02 | Đã đăng nhập mà mở `/login` vẫn thấy form | Đã chạy | Minor. Chốt 23/12: chuyển về trang chính theo vai trò |
| Q15 | S14, M | "Sửa trạm" đổ dữ liệu vào form nằm phía trên tầm nhìn, không cuộn, không chuyển focus. "In mã QR" và dòng báo kết quả ở đầu trang cũng vậy (đọc code) | Đã chạy | Minor |
| Q16 | S13 (S14: đọc code) | Lỗi 500 mà vẫn ghi "Chưa có tài khoản nào." ngay dưới câu lỗi, không có "Thử lại" | Đã chạy | Minor |
| Q17 | S11 | Mở trạm bằng Enter: focus rơi về `body`, Tab tiếp theo nhảy qua "Danh sách". Khung chi tiết không có `h1` | Đã chạy | Minor |
| Q18 | S11 | Đang xem chi tiết trạm mà bấm Back: rời khỏi trang, không về danh sách | Đã chạy | Minor. Chốt 23/12: Back thì về danh sách |
| Q19 | S11, S12, S06 | Giờ theo múi giờ của máy, còn `/sac`, `/vi`, `/lich-su` theo giờ Việt Nam. Máy đặt UTC: cùng một lượt giữ hiện 12:48 và 19:48. S12, S06: đọc code | Đã chạy | Minor |
| Q20 | S11, T | Lúc mở trang, ghim của trạm phía đông nằm dưới panel | Đã chạy | Không còn. 23/12 đo với toạ độ 47 trạm ở 8 cỡ màn 375–1440px: 0 ghim nằm dưới panel. Hết nhờ lần sửa bản đồ ở PR #72, đợt 3 không sửa gì thêm |
| Q21 | S17, ≤ 960px | Esc không đóng menu | Đã chạy | Minor |
| Q22 | S10, S06, S08 | `GET /sessions/me` trả `data: null`: S10 đứng mãi ở "Đang tải lịch sử…". Kiểm lại 23/12: S06 và S08 cũng hỏng theo | Đã chạy | Minor |
| Q23 | chung | Tương phản thiếu. Số đo trên trang thật ở R05. Viền ô nhập trên trắng 1,39:1 (chuẩn 3:1), tính từ CSS | Đã chạy | Minor |
| Q24 | chung | Tiêu đề tab giống nhau ở mọi trang | Đọc code | Minor |
| Q25 | S05 | `npm run dev`: F5 sau khi nạp thành công thì "Nạp tiền thành công" thành "Đã nhận kết quả từ VNPay.". Trên **bản build không bị**, F5 vẫn ra "Nạp tiền thành công". Do StrictMode, không ghi thành bug | Đã chạy (dev và build) | bỏ qua |
| Q26 | S10 | `aria-controls` trỏ tới id không tồn tại khi dòng đang đóng | Đọc code | Minor |
| Q27 | S01 | Thẻ hero ghi tên trạm thật nhưng % pin và kW là số minh hoạ; thẻ bước 1 ghi "19 cổng đang trống quanh bạn". Hai chỗ này không có nhãn "Số liệu minh hoạ" như khối bản đồ. Dùng số cố định trên trang chủ là việc nhóm đã thống nhất (`components/landing/lx/data.js`), chỉ hỏi chuyện nhãn. Cổng mất kết nối ghi "Bảo trì", cổng có người giữ ghi "Đang sạc" | Đã chạy | Minor. Chốt 23/12: gắn nhãn "Số liệu minh hoạ" |
| Q28 | S01, S08 | Trang chủ: "Bảng giá giữ nguyên trong cả phiên sạc". Trang sạc: "điện sạc sau giờ đó tính giá mới". Khách dễ hiểu là mâu thuẫn | Đọc code | Minor. Chốt 23/12: sửa câu ở trang chủ, nói rõ bảng giá chốt lúc bắt đầu sạc nhưng sang khung giờ khác thì tính theo giá khung đó |
| Q29 | chung | Giao diện gọi "Quản lý trạm", tài liệu gọi "đối tác mặt bằng" | Đọc code | Không phải lỗi. Chốt 23/12: giao diện giữ "Quản lý trạm" |
| Q30 | S08, S06 | Đếm ngược mỗi giây nằm trong vùng `aria-live="polite"`, trình đọc màn hình có thể đọc liên tục | Đọc code. Bản sửa đã xem trên DOM, chưa nghe bằng trình đọc màn hình | Minor |
| Q31 | S01, D | Cửa sổ 1568×709: ba tab trong thẻ "Cổng sạc lúc này" bị cắt đầu, ghi "sạc VinFast BN001" thay vì "Trạm sạc VinFast BN001". Code bỏ chữ "Trạm" ở đầu tên | Đã chạy | Minor |
| Q32 | S14 | `GET /price-tiers` lỗi: trang vẫn cho "Thêm bậc" và "Lưu bảng giá" trên bảng trống. `PUT /price-tiers` thay cả bảng, nên bấm lưu là mất các bậc đang có | Đã chạy | Major |
| Q33 | S15 | Hai bảng theo trạm: thanh của trạm đứng đầu bị số tiền cạnh nó ép ngắn lại, nên thanh không đúng tỉ lệ với số | Đã chạy | Minor |
| Q34 | S01 | Mở hộp "Cần đăng nhập": header trang chủ vẫn sáng, nằm trên nền tối của hộp (`z-index` 1200 so với 400), bấm chuột vào được | Đã chạy | Minor |
| Q35 | S01 | Số trong thẻ "Cổng sạc lúc này" đổi mỗi 1,6 giây và nằm trong vùng `aria-live="polite"`, trình đọc màn hình có thể đọc liên tục | Đọc code | Minor |
| Q36 | S12 | Tải trạm lỗi: có câu lỗi nhưng không có "Thử lại", phải F5 | Đã chạy | Minor |
| Q37 | S11 | Nút "Giữ 30 phút" lấy số 30 viết sẵn trong frontend, không theo `holdMinutes` của `GET /config` | Đọc code | Minor |
| Q38 | S15 | Khoảng ngày mặc định tính theo múi giờ của máy, backend hiểu là ngày Việt Nam. Máy đặt UTC, từ 0 tới 7 giờ sáng giờ Việt Nam thì "Đến ngày" là hôm qua | Đọc code | Minor |
| Q39 | S12 | Đổi trạm mà phiên của trạm mới chưa tải xong hoặc tải lỗi: phiên của trạm cũ, kèm nút "Dừng phiên", vẫn nằm dưới tên trạm mới | Đã chạy | Major |
| Q40 | S12 | Lỗi khi gửi form "Đóng sự cố" hiện ở phía trên thẻ "Cổng sạc", cách form cả một màn hình, nên nút trông như không làm gì | Đã chạy | Minor |
| Q41 | S12 | Đóng tay với số kWh ngoài khoảng: khoảng được phép ghi hai lần, vì câu lỗi của backend đã có khoảng mà trang nối thêm `(min–max kWh)` | Đọc code | Minor |
| Q42 | S12 | Admin chưa có trạm nào: tiêu đề trang ghi "Quản lý trạm" trong khi menu ghi "Vận hành trạm" | Đọc code | Minor |
| Q43 | S15 | Ô "Số phiên" từ 1.000 trở lên không có dấu chấm nghìn ("1210"), khác các số tiền bên cạnh | Đã chạy | Minor |
| Q44 | S12 | Tải sự cố lỗi: câu lỗi bị xoá ngay khi trang chọn xong trạm, còn lại dòng "Trạm không có sự cố nào chưa đóng.". Ngược lại, tải trạm hoặc phiên lỗi rồi lần tải lại ngầm được thì câu lỗi vẫn nằm đó | Đã chạy | Minor |

Đã chạy và **đạt**, vẫn nên chạy lại: bấm đúp "Bắt đầu sạc", "Nạp", "Tạo tài khoản" chỉ gửi 1 request; mở `/sac/st01-1` khi chưa đăng nhập rồi quay lại đúng trang; Esc đóng hộp thoại và trả focus về nút.

### 4.2 Review thiết kế

Làm bằng skill `ui-design-review:ui-review` ngày 23/12/2026, trên bản build của commit `dd0e3c6` với API giả. Đã nhìn tận mắt 17 màn hình ở 375, 768, 1440px và khoảng 30 trạng thái (đang sạc, chờ rút súng, lỗi, rỗng, form mở, menu, trợ lý), thêm một lượt 640×360 tương đương phóng to 200%. Phần trợ lý AI đang viết dở không nằm trong lượt này.

**Đã sửa, đã vào `main`:** R01, R02, R03, R05, R06, R24, R25, R26, R27, R28 (PR #72); R04, R17 (PR #74); R12, R13, R14, R20, R21, R22 (PR #76); R15 (PR #77); R07, R08, R09, R10, R11, R16, R18, R19 (PR #78).

**Đã sửa 29/12, trên nhánh `feature/sua-loi-nho`:** R29, R30, R31, R32.

**Chưa sửa:** R23 (để sau, chốt 24/12).

Test nhánh chưa có bản sửa thì vẫn gặp. Điểm nào đã sửa thì kiểm lại đúng số đo trong bảng: còn lỗi thì ghi là lỗi tái phát.

**Phải sửa** (gợi ý Major)

| Mã | Màn hình | Hiện tượng và số đo | Vì sao hại | Gợi ý sửa |
|---|---|---|---|---|
| R01 | S11, mọi cỡ | Với toạ độ 47 trạm trong DB dev, ghim 36px chồng lên nhau. M: 46/47 ghim đè ghim khác, 38 ghim cách nhau dưới 12px. D: 31 và 20 | Lúc mở trang không đọc được số cổng trống, chạm ghim này ra trạm kia. Đường vòng: dùng danh sách hoặc phóng to | Gộp các ghim gần nhau thành một ghim ghi số trạm. Nếu cần thêm thư viện thì hỏi nhóm trước |
| R02 | S01, T và M | Thẻ "Bước 2 · Nạp ví". T (đo ở 768 và 800px): tiêu đề, "số dư tối thiểu…", "VNPay" tràn ra ngoài thẻ trắng, nằm trên ảnh nền tối (800px: thẻ hết ở 732, chữ tới 753). M: cột chữ còn 32–43px, mỗi dòng một từ | Chữ không đọc được ngay ở khối giải thích cách dùng | Cho dòng số tiền xuống hàng (`flex-wrap`), đặt `min-width: 0` cho thẻ |
| R03 | S01, M | 4 ô số liệu: cột phải nằm ở 242–407px trên màn 375 và 390px, mất mép phải, không cuộn tới được | Trông như trang lỗi | Cột lưới `minmax(0, 1fr)`, thu nhỏ biểu đồ con |
| R05 | nhiều trang | Chữ thiếu tương phản, đo trên trang: "gói gọn trong … bước." 2,30:1 (chữ lớn, cần 3); "3/5 trống" ở S01 3,37; số trên ghim S11 3,37 (xanh) và 3,58 (xám); chữ gợi ý trong ô nhập 3,33; nhãn "Cần kiểm tra", "Đang xảy ra" ở S12 4,34 (cần 4,5) | Khó đọc ngoài nắng, là lúc tài xế đứng ở trụ | Chữ xanh nhỏ dùng `--color-green-2` (5,42) thay `--color-accent` |
| R06 | S15 | Số lượt từng giờ chỉ hiện khi rê chuột (`title`), trang ghi "Rê chuột lên cột để xem số lượt". 24 cột, 0 cột Tab tới được | Điện thoại và bàn phím không xem được số | In số trên các cột khác 0, như cột cao nhất đang làm |
| R28 | S01, T | Từ 761 tới 1100px bản đồ trang chủ cao 0px, không hiện. Khung còn một cột nhưng giữ chiều cao cố định, danh sách trạm chiếm hết chỗ | Mất hẳn bản đồ, chỉ còn linh vật chỉ tay vào khoảng trống | Bỏ chiều cao cố định từ 1100px thay vì từ 760px |

**Nên sửa** (gợi ý Minor)

| Mã | Màn hình | Hiện tượng và số đo | Vì sao hại | Gợi ý sửa |
|---|---|---|---|---|
| R04 | S08 | "Dừng" cùng kiểu nút chanh với "Bắt đầu sạc", chạm một lần là gửi lệnh, không hỏi lại. Phiên đã dừng không sạc tiếp được | Lỡ tay là mất lượt sạc, phải rút súng làm lại. Bên quản lý bấm "Dừng phiên" thì lại có hỏi | Đổi sang nút phụ, thêm bước hỏi lại (chốt 23/12) |
| R07 | S15 | D: cột tên 94px, cột thanh 690px; tên thật xuống 3–5 dòng, mỗi hàng cao từ 94px. 47 trạm: trang dài 7.952px ở D, 9.718px ở M. M: thanh chỉ còn vài px, không so sánh được | Phải cuộn rất lâu, tên khó đọc | Cho cột tên rộng hơn, giới hạn bề rộng thanh, hiện 10 trạm đầu rồi "Xem tất cả" |
| R08 | S12, M | 4 ô số liệu xếp dọc đẩy "Cổng sạc" xuống 816px và phiên "Cần kiểm tra" xuống 1.436px, màn cao 812px. Nhãn "Cần kiểm tra" không nói kiểm tra gì; owner chỉ có nút "Dừng phiên" | Việc gấp nhất nằm sâu nhất | Xếp số liệu 2×2, đưa phiên cần kiểm tra lên đầu, thêm một câu hướng dẫn |
| R09 | S12, S13, M | Cột nút dính bên phải che "Chi tiết", "Trạng thái" của sự cố và "Vai trò", "Trạng thái" của tài khoản. Không có dấu hiệu cuộn ngang được | Đóng sự cố, khoá tài khoản mà không thấy trạng thái | Đưa thông tin xuống dòng phụ như `/lich-su` ở M |
| R10 | S13, S14 | Khoảng cách 0px: ô mật khẩu và "Tạo tài khoản", "Thêm cổng" và "Tạo trạm", tiêu đề form và nhãn đầu tiên. Tiêu đề "Bảng giá theo công suất" thụt 24px (M: 16px) so với nội dung | Trông như lỗi, dễ bấm nhầm ở M | Dùng `--space-md` như các form khác |
| R11 | S14, M | "Danh sách trạm" nằm ở 1.766px, dưới bảng giá và form tạo trạm | Việc hay làm nhất là tìm trạm thì phải cuộn hai màn hình | Đưa danh sách lên đầu, gập bảng giá và form bằng `FoldButton` |
| R12 | S08 | Mức chọn sẵn luôn là 100.000đ, kể cả khi số dư 80.000đ hoặc 5.000đ. Mở trang là thấy ngay cảnh báo vàng | Cảnh báo cho việc tài xế chưa làm | Chọn sẵn mức nhỏ hơn giữa số dư và `defaultAmountLimit` |
| R13 | S08, S09, S14 | Ô tiền hiện `100000`, mọi chỗ khác là `100.000đ` | Dễ thừa thiếu một số 0 | Hiện lại số đã định dạng dưới ô |
| R14 | S11, M | Thanh "Bản đồ/Chi tiết" đè lên nút "Giữ 30 phút" ở 375 và 390px, tấm kéo ở nấc giữa, cuộn hết vẫn đè. Ở 640×360 thanh này che cả tên trạm | Nút chính bị che chữ | Thêm khoảng trống dưới cho nội dung panel |
| R15 | S06, 375×812 | Lúc mở trang, "Hỏi trợ lý" che kín link "Xem tất cả". 360×740 và 390×844 không bị | Phải cuộn mới bấm được | Chừa khoảng trống dưới, hoặc thu nút thành biểu tượng ở M |
| R16 | S01 | "Bắt đầu với tài khoản tài xế" mở hộp chỉ có "Đóng", "Đăng nhập" | Người mới chưa có tài khoản phải tự tìm "Đăng ký" ở trang sau | Thêm "Đăng ký" vào hộp |
| R17 | S01, M | Linh vật đè lên câu "Từ lúc tìm trạm tới lúc trả tiền…"; "© 2026 SạcĐâu" nằm đè dưới chữ SạcĐâu cỡ lớn ở chân trang; T: đồng xu che "Bước 2 · Nạp ví" | Mất chữ | Dời hoặc ẩn hình trang trí dưới 1024px |
| R18 | S02, S03 | Nút chính màu đen; các trang khác nút chính màu chanh | Hai kiểu cho cùng một việc | Chọn một kiểu |
| R19 | nhiều trang | Cùng trạng thái khác màu. "Chưa cắm súng": đỏ ở S06, xám ở S10. "Đang trống": xám ở S08, xanh ở S11, S12. "Đang sạc": cam ở S11, chanh ở S12. Nhãn ghim "0/6 trống" màu xanh dù hết cổng | Màu không còn đáng tin | Lấy màu từ một bảng chung theo `utils/portState.js` |
| R20 | S08, D | Thẻ rộng khoảng 1.150px, ô nhập 6 chữ số trải hết thẻ, câu ước tính dài khoảng 134 ký tự một dòng | Mắt phải đi xa giữa số tiền và nút | Giới hạn form khoảng 640px |
| R24 | S11 | Tab tới được ghim lẻ nhưng Enter không mở trạm (đã thử trên bản build). Ghim gộp thì Enter chạy | Người dùng bàn phím tưởng bản đồ hỏng. Đường vòng: danh sách bên cạnh | Nghe thêm `keydown` như ghim gộp trong `StationMap.jsx` |
| R25 | S15, M | Biểu đồ theo giờ rộng 712px trong khung hẹp hơn 375px, mở ra chỉ thấy tới khoảng 10h, không có dấu hiệu cuộn ngang được | Bỏ sót giờ cao điểm chiều tối | Làm mờ mép phải, hoặc ghi "Vuốt ngang để xem hết" |
| R26 | S01, M | Thẻ tên trạm cạnh ghim đang chọn trên bản đồ trang chủ bị cắt ở mép phải ("3/5 cổng trống · 2…") | Mất công suất của trạm | Ở M đặt thẻ phía trên ghim |
| R27 | S11 | Chữ hiện khi rê chuột lên ghim lẻ giữ số cổng trống lúc mở trang, không đổi theo WebSocket. Số in trên ghim thì đổi đúng | Hai số khác nhau cho một trạm | Cập nhật `title` như ghim gộp đang làm |

**Làm thêm khi rảnh** (Minor)

| Mã | Màn hình | Hiện tượng | Gợi ý sửa |
|---|---|---|---|
| R21 | S06 | Link dưới số dư chỉ ghi "Ví" | "Nạp tiền" |
| R22 | S11 | Giờ cập nhật hiện hai lần cạnh nhau ("19:41" và "dữ liệu lúc 19:41") | Bỏ một chỗ |
| R23 | S01 | 26 cỡ chữ và 12 mức bo góc, nhiều cỡ chỉ lệch 0,3px (14,1 / 14,4 / 14,7). `tokens.css` có 7 cỡ cố định | Gom về token |
| R29 | S14, T và M | Bảng giá có 3 khung giờ nên rộng hơn thẻ (375px: bảng 398px trong khung 309px), phải cuộn ngang mới thấy "Xoá bậc". Ở 768px khuất cả cột "Cao điểm" | Ở M xếp mỗi bậc thành một khối dọc |
| R30 | S01, 961–1100px | Khung trang chủ co theo bề rộng nên chữ nhỏ nhất trong thẻ "Cổng sạc lúc này" chỉ còn 10,0px ở 961px, 10,7px ở 1024px, 11,5px ở 1100px | Đặt mức co tối thiểu, hoặc cho thẻ xuống dưới hai nút từ 1100px |
| R31 | S14, T | Form tạo trạm, dòng "Cổng 1": chữ giá và nút "Xoá" cao hơn giữa ô nhập khoảng 14px, vì căn theo cả nhãn lẫn ô | Căn theo ô nhập |
| R32 | S10, D | Dòng phiên có phí chiếm chỗ: nhãn "Bạn dừng" và "Phí chiếm chỗ" dính liền nhau, không có khoảng cách | Cho hai nhãn cách nhau như các nhãn khác trong bảng |

**Đang tốt, đừng làm hỏng khi sửa:** trang đang sạc chỉ có một số lớn và một nút; trạng thái lỗi và rỗng nào của tài xế cũng có nút đi tiếp; bảng lịch sử và ví ở M gọn, không phải cuộn ngang; viền focus thấy rõ.

**Lượt review chưa phủ:** Safari, điện thoại thật, trình đọc màn hình, chế độ giảm chuyển động, trụ và backend thật.

### 4.3 Cho agent làm lại review thiết kế

Chạy sau khi xong mục 2.1, và chạy lại sau mỗi đợt sửa giao diện:

1. Có skill `ui-design-review:ui-review` (Claude Code, plugin UI Design Review) thì gọi skill đó. Không có thì soi theo 10 mặt: mục đích, thứ bậc, bố cục, nhất quán, câu chữ, vẻ rập khuôn, accessibility, chạm và nhập, trạng thái, thói quen nền tảng.
2. Phải nhìn trang đã render. Chỉ đọc code thì ghi rõ "đọc code", không ghi "đã kiểm".
3. Với mỗi màn hình, viết ra trước một câu: trang để làm gì, ai dùng, việc chính là gì. Việc chính không thấy ngay trong màn hình đầu ở M là một điểm cần ghi.
4. Chuẩn đối chiếu là mục 1.1. Skill gợi ý khác `tokens.css` hoặc component có sẵn thì theo dự án.
5. Ghi theo mẫu bảng 4.2, đánh số tiếp từ R33. Ý kiến thuộc về gu thì ghi riêng, không xếp thành bug.
6. Chỉ review. Không gọi `ui-design-review:ui-polish` khi chưa được giao sửa.

## 5. Ghi nhận bug

### 5.1 Quy tắc

- **Không tự sửa code.** Được phép chỉ ra file nghi ngờ, không mở PR, không gửi patch.
- Mỗi bug làm lại được ít nhất 2 lần. Chỉ thấy 1 lần thì ghi "không ổn định" kèm số lần thử.
- Một nguyên nhân gây lỗi ở nhiều trang thì ghi 1 bug, liệt kê các trang.
- Trùng với mục 4 thì ghi mã `Q…` hoặc `R…`.
- Không ghi mật khẩu, cookie, token, email người thật vào báo cáo và ảnh.
- Backend không trả `requestId` trong response. Ghi giờ chính xác tới giây để tra log backend.

### 5.2 Mức độ

| Mức | Khi nào |
|---|---|
| **Blocker** | Không đăng nhập, sạc, dừng, nạp ví được; trắng trang với dữ liệu thật; sai số tiền; thấy dữ liệu của người khác; request ghi bị lặp |
| **Major** | Làm được nhưng phải đi vòng; thông tin hiện sai; layout vỡ ở viewport bắt buộc; không dùng được bằng bàn phím |
| **Minor** | Lệch căn chỉnh, chính tả, tương phản, trạng thái hiếm gặp |

### 5.3 Mẫu

```markdown
### UI-<số> <tiêu đề: ở đâu, sai gì>
- Mức độ: Blocker | Major | Minor
- Route: /…            Màn hình: S..   Mã kiểm: LAY-1 / E08 / Q01
- Viewport: 390×844    Trình duyệt: …   Vai trò: …
- Chế độ: MOCK | REAL  Bản: dev | build  Commit: …
- Giờ xảy ra: yyyy-mm-dd hh:mm:ss (+07:00)
- Tiền đề: …
- Các bước:
  1. …
- Mong đợi: … (nguồn: LUONG_NGHIEP_VU.md mục … / contracts.md mục … / mục … của spec này)
- Thực tế: …
- Ảnh: UI-<số>-truoc.png, UI-<số>-sau.png
- Console / pageerror: … (hoặc "không có")
- Request lỗi: <method> <url> → <status>, error.code, error.message (hoặc "không có")
- Tái hiện: n/m lần
- File nghi ngờ (nếu biết): …
```

Trước khi chụp ảnh "sau", chờ hết hiệu ứng: 5 giây ở trang chủ, 1 giây ở trang khác.

### 5.4 Báo cáo cuối

`bao-cao.md` gồm: môi trường đã dùng (commit, bản dev hay build, chế độ, tài khoản theo vai trò), số bug theo mức độ, danh sách bug, kết quả từng dòng mục 4, phần **chưa test được và vì sao**, dữ liệu `UIT` đã tạo, và checklist mục 8 đã tick.

## 6. Thứ tự chạy

1. Kiểm điều kiện mục 1.3. Thiếu phần REAL thì vẫn chạy hết phần MOCK và ghi rõ phần còn thiếu.
2. Quét mục 2.1 qua mọi màn hình × viewport bằng MOCK.
3. MOCK: E01, E06, E10, E16, E17, E18, E19.
4. REAL: E02, E03, E04, E07, E05, E08, E09, E11, E12, E13, E14, E15, E20.
5. Review thiết kế theo mục 4.3.
6. Kiểm lại mục 4.1 và 4.2, viết báo cáo.

Không cần tạo thật mọi trạng thái: phiên sạc thật tốn vài phút mỗi lần, dùng MOCK cho các trạng thái ở bảng S08.

## 7. Cần người xác nhận

`[NEEDS_CONFIRMATION]` — chưa có trả lời thì ghi quan sát, không xếp mức độ.

1. Tài khoản admin để test, và tài khoản owner của ST01.
2. Ai tắt captcha và khởi động lại backend trước lượt REAL.
3. ~~Đã đăng nhập mà mở `/login`~~ Chốt 23/12: chuyển về trang chính theo vai trò (Q14). `/register` chưa chốt.
4. ~~Back khi đang xem chi tiết trạm~~ Chốt 23/12: về danh sách (Q18).
5. Trang chủ khi API lỗi: hiện trạm mẫu, có nhãn "Số liệu minh hoạ" (Q27), không báo lỗi. Vậy có được không. Trong khối "Hành trình", thẻ "Đang sạc" (+18,4 kWh) và thẻ ví (100.000đ, −77.280đ) cũng là số minh hoạ mà chưa có nhãn: có cần gắn nhãn như thẻ bước 1 không.
6. ~~Câu "Bảng giá giữ nguyên trong cả phiên sạc"~~ Chốt 23/12: viết lại cho rõ (Q28).
7. ~~Gọi vai trò `owner` là gì~~ Chốt 23/12: giao diện giữ "Quản lý trạm" (Q29).
8. Câu lỗi "code trạm đã tồn tại" có đổi sang tiếng Việt không.
9. Gõ thẳng URL của vai trò khác thì bị đưa về `/` không thông báo: giữ hay thêm câu báo. Hai nút ở trang chủ thì đã xong (Q13).
10. Bộ lọc, khoảng ngày báo cáo có cần giữ sau F5 không. Hiện không giữ. Trạm đang chọn ở `/stations` thì giữ, là hệ quả của Q18, còn ở `/station-dashboard` thì không; có muốn vậy không.
11. Mức accessibility phải đạt. File này tạm lấy WCAG 2.2 AA vì repo không ghi.
12. ~~Tài xế bấm "Dừng" có cần hỏi lại không~~ Chốt 23/12: có, khi đang sạc (R04).
13. Trình duyệt phải hỗ trợ. Repo không ghi; tạm lấy Chrome mới nhất, xem thêm Safari iOS nếu có máy.

## 8. Checklist tổng hợp

`[x]` đạt, `[!]` có bug (ghi mã), `[-]` không chạy được (ghi lý do). Không để trống ô nào khi nộp.

### 8.1 Màn hình × viewport (mục 2.1 và 2.2)

| Màn hình | D 1440 | L 1280 | T 768 | M 390 | S 360 | Bug / ghi chú |
|---|---|---|---|---|---|---|
| S01 `/` | [ ] | [ ] | [ ] | [ ] | — | |
| S02 `/login` | [ ] | [ ] | [ ] | [ ] | — | |
| S03 `/register` | [ ] | [ ] | [ ] | [ ] | — | |
| S04 trang tạm, 404 | [ ] | [ ] | [ ] | [ ] | — | |
| S05 `/payment-result` | [ ] | [ ] | [ ] | [ ] | — | |
| S06 `/driver-dashboard` | [ ] | [ ] | [ ] | [ ] | [ ] | |
| S07 `/sac` | [ ] | [ ] | [ ] | [ ] | — | |
| S08 `/sac/:code` | [ ] | [ ] | [ ] | [ ] | [ ] | |
| S09 `/vi` | [ ] | [ ] | [ ] | [ ] | [ ] | |
| S10 `/lich-su` | [ ] | [ ] | [ ] | [ ] | [ ] | |
| S11 `/stations` driver | [ ] | [ ] | [ ] | [ ] | — | |
| S11 `/stations` owner, admin | [ ] | [ ] | [ ] | [ ] | — | |
| S12 `/station-dashboard` owner | [ ] | [ ] | [ ] | [ ] | — | |
| S12 `/station-dashboard` admin | [ ] | [ ] | [ ] | [ ] | — | |
| S13 `/admin/users` | [ ] | [ ] | [ ] | [ ] | — | |
| S14 `/admin/stations` | [ ] | [ ] | [ ] | [ ] | — | |
| S15 `/reports` owner | [ ] | [ ] | [ ] | [ ] | — | |
| S15 `/reports` admin | [ ] | [ ] | [ ] | [ ] | — | |
| S16 Trợ lý | [ ] | [ ] | [ ] | [ ] | — | |
| S17 Thanh điều hướng, 3 vai trò | [ ] | [ ] | [ ] | [ ] | — | |

### 8.2 Màn hình × nhóm kiểm

| Màn hình | Layout | Typography | Interactive | Forms | Network | Navigation | A11y |
|---|---|---|---|---|---|---|---|
| S01 | [ ] | [ ] | [ ] | — | [ ] | [ ] | [ ] |
| S02 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S03 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S04 | [ ] | [ ] | [ ] | — | — | [ ] | [ ] |
| S05 | [ ] | [ ] | [ ] | — | [ ] | [ ] | [ ] |
| S06 | [ ] | [ ] | [ ] | — | [ ] | [ ] | [ ] |
| S07 | [ ] | [ ] | [ ] | [ ] | — | [ ] | [ ] |
| S08 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S09 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S10 | [ ] | [ ] | [ ] | — | [ ] | [ ] | [ ] |
| S11 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S12 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S13 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S14 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S15 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S16 | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| S17 | [ ] | [ ] | [ ] | — | — | [ ] | [ ] |

### 8.3 Kịch bản E2E

| Kịch bản | D | M | Chế độ đã chạy | Bug / ghi chú |
|---|---|---|---|---|
| E01 Khách xem trang chủ | [ ] | [ ] | | |
| E02 Quét QR khi chưa đăng nhập | [ ] | [ ] | | |
| E03 Đăng nhập sai, phân quyền | [ ] | [ ] | | |
| E04 Đăng ký | [ ] | [ ] | | |
| E05 Tìm trạm, giữ trụ | [ ] | [ ] | | |
| E06 Form sạc | [ ] | [ ] | | |
| E07 Nạp ví | [ ] | [ ] | | |
| E08 Sạc trọn phiên | [ ] | [ ] | | |
| E09 Phiên không bắt đầu | [ ] | [ ] | | |
| E10 Lịch sử | [ ] | [ ] | | |
| E11 Vận hành trạm | [ ] | [ ] | | |
| E12 Sự cố, cảnh báo | [ ] | [ ] | | |
| E13 Tài khoản | [ ] | [ ] | | |
| E14 Trạm, bảng giá, QR | [ ] | [ ] | | |
| E15 Báo cáo | [ ] | [ ] | | |
| E16 Chịu lỗi mạng | [ ] | [ ] | | |
| E17 Phiên hết hạn | [ ] | [ ] | | |
| E18 Chỉ bàn phím | [ ] | [ ] | | |
| E19 Trợ lý | [ ] | [ ] | | |
| E20 Đăng xuất | [ ] | [ ] | | |

### 8.4 Trước khi nộp

- [ ] Đã kiểm lại Q01–Q44 và R01–R32, ghi kết quả từng dòng
- [ ] Đã review thiết kế theo mục 4.3
- [ ] Đã chạy một lượt với múi giờ `UTC` và một lượt với giảm chuyển động
- [ ] Đã kiểm S05 và INT-3 trên bản build
- [ ] Bảng giá đã trả về như ban đầu, trạm `UIT` đã ngừng, cổng ST01 không còn bảo trì
- [ ] Mỗi bug đủ route, viewport, bước, ảnh, console, request, mức độ
- [ ] Không sửa file nào trong repo: `git status` giống lúc bắt đầu
