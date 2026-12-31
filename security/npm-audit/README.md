# npm audit — nhật ký

Chạy định kỳ (Phase 4/6), lưu kết quả `npm audit` (text + json) kèm ngày tháng. Không tự `npm audit fix --force`
nếu fix kéo theo breaking change cho gói lõi — phải báo nhóm trước (xem `docs/TECH_STACK.md` mục 1).

## 2026-12-31

- **frontend**: 0 cảnh báo.
- **backend**: 0 cảnh báo ở gói chạy thật (`npm audit --omit=dev`). 21 cảnh báo (1 critical, 3 high, 17 moderate) ở gói dev, đến từ `jest` và `node-pg-migrate`.
- `ws`, `body-parser`, `qs` và `react-router-dom` của đợt 09/12 đã hết cảnh báo.
- Chưa sửa phần còn lại: vá `glob` đòi nâng `node-pg-migrate` lên 9.0.1 (đổi major), phải qua nhóm.

## 2026-12-10

Chỉ chạy backend: 23 cảnh báo (1 critical, 4 high, 18 moderate), bằng đợt 09/12. Kết quả: `backend-2026-12-10.txt`.

## 2026-12-09

Chạy trên nhánh `feature/demo` trước buổi demo Web an toàn. Kết quả đầy đủ: `backend-2026-12-09.{txt,json}`, `frontend-2026-12-09.{txt,json}`.

- **backend**: 23 cảnh báo (1 critical, 4 high, 18 moderate).
  - Ảnh hưởng lúc chạy (đi qua API/WebSocket):
    - `ws` 8.22.0 (high, gói trực tiếp): DoS làm cạn bộ nhớ bằng gói ping liên tục. Bản vá `8.23.1`, cùng major.
    - `body-parser` (high) và `qs` (moderate), kéo theo từ `express` 4.22.3: DoS với request nén có byte thừa; `qs.stringify` ném lỗi. Có bản vá không đổi major (`npm audit fix`).
  - Chỉ dùng lúc dev/test, không lộ qua API: `cross-spawn` (critical, chỉ khi spawn file `.bat` trên Windows), `glob` và `node-pg-migrate` (high, CLI migrate), `jest`/`babel-*`/`minimatch` (moderate). Vá `glob` đòi nâng `node-pg-migrate` lên `9.0.1` (đổi major).
- **frontend**: 2 high, `react-router`/`react-router-dom` 7.18.4: DoS khi mở đường dẫn rất dài. Bản vá `7.18.7`, cùng major.
- Quyết định: **chưa sửa trước buổi demo** (đổi version phải qua nhóm, `docs/TECH_STACK.md` mục 1). Đề xuất sau demo: nâng `ws` lên `8.23.1`, `react-router-dom` lên `7.18.7`, chạy `npm audit fix` (không `--force`) cho `body-parser`/`qs`, rồi chạy lại `npm test` và `npm run build`. Để `node-pg-migrate` 9 sang đợt khác vì đổi major.

## 2026-10-14

- **frontend**: `found 0 vulnerabilities`.
- **backend**: 22 lỗ hổng (20 moderate, 2 high) — **toàn bộ đều ở dev dependency, không lộ qua API lúc chạy**:
  - `glob` (qua `node-pg-migrate`, high — command injection ở CLI `glob -c`, chỉ ảnh hưởng nếu tự chạy CLI đó bằng tay, migration của mình không dùng flag này) — fix đòi nâng `node-pg-migrate` lên `9.0.0` (breaking).
  - `sprintf-js`/`argparse`/`js-yaml`/`istanbul`/`jest-*`/`babel-*` (qua `ts-jest`/`jest`, moderate — DoS qua input không kiểm soát, chỉ chạy lúc `npm test`) — fix đòi hạ `ts-jest` xuống bản cũ hơn hiện tại (breaking, có thể phá test).
  - Quyết định: **chưa fix**, rủi ro thực tế thấp (dev-only), để team đồng ý trước khi đổi version `node-pg-migrate`/`ts-jest`.
  - Các gói mới thêm ở Phase 4 (`zod`, `express-rate-limit`, `pino`, `pino-http`, `pino-pretty`) không nằm trong danh sách lỗ hổng.
