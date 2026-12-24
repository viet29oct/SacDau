# Tách lớp ảnh mascot

`cut_layers.py` đọc ảnh gốc ở `frontend/public/images/mascot/` và ghi các lớp vào `frontend/src/components/mascot/rig/`. CSS cử động các lớp đó (`src/components/mascot/mascot.css`).

Chỉ cần chạy khi đổi ảnh gốc hoặc thêm tư thế. Ảnh đã tách được commit sẵn, nên chạy app và `npm run build` không cần Python.

## Chạy

Cần Python 3.11 trở lên. Trong thư mục `frontend/scripts/mascot/`:

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt    # macOS, Linux: .venv/bin/python
.venv/Scripts/python cut_layers.py
```

Không đổi gì mà chạy lại thì ra đúng file cũ, `git status` không báo thay đổi. Nếu có thay đổi thì xem lại version trong `requirements.txt`: bản OpenCV khác có thể nén WebP khác.

## Các lớp

Mọi lớp cùng khung 320x320 nên chồng lên nhau là khớp. Riêng `hero` là 420x498, lấy từ `public/images/mascot/landing/hero.webp`, chỉ dùng ở trang chủ nên không căn theo `hello`. Mỗi tư thế xếp từ sau ra trước:

| Tư thế | Lớp | Là gì |
|---|---|---|
| `hello` | `hello-arm` | Tay vẫy, nằm sau thân. Có thêm một đoạn khuất trong thân để xoay không hở |
| | `hello-body` | Thân, mắt mở, tay phải, chân. Đã bỏ tay vẫy và miệng |
| | `hello-mouth` | Miệng. Để yên, tách sẵn cho lúc nói chuyện |
| | `hello-blink` | Mắt nhắm lấy từ ảnh `sleepy`, kèm da che mắt mở. Bình thường ẩn |
| | `hello-glow` | 4 vạch pin sáng hơn, có quầng. Chỉ hiện khi có prop `busy` |
| `thinking` | ảnh gốc | Tay đè lên thân nên không tách |
| | `thinking-glow` | Cả 4 vạch pin lúc sáng, chừa chỗ tay che. Chỉ hiện khi có prop `busy` |
| `found` | `found-body` | Thân, đã bỏ mắt |
| | `found-eyes` | Mắt cười, kèm da xung quanh. Nheo lại bằng `scaleY` |
| `oops` | `oops-arm-left`, `oops-arm-right` | Hai tay, nằm sau thân, có đoạn khuất như `hello-arm` |
| | `oops-body` | Thân, mặt, chân |
| `sleepy` | ảnh gốc | Chữ Z vẽ bằng SVG trong `Mascot.jsx` |
| `hero` | `hero-body` | Thân, mặt, chân và tay không vẫy. Đã vẽ lại phần thân bị tay vẫy che |
| | `hero-arm` | Tay vẫy, nằm trước thân nên cắt theo viền |

## Căn các tư thế

Ảnh gốc vẽ khác cỡ nhau tới 8%. Script in ra `inset` và hàng bàn chân của từng tư thế để đầu và chân trùng với `hello`; chép vào `.mascot--<tư thế> .mascot__rig` trong `mascot.css`. Căn bằng CSS thay vì co ảnh cho khỏi mờ.

## Thêm tư thế

1. Mở ảnh gốc phóng to, ghi toạ độ mép thân, vai, mắt, miệng. Không dùng lại toạ độ của tư thế khác.
2. Thêm toạ độ và lời gọi `write('<tư thế>-<lớp>', …)` vào `main()`. Có sẵn `cut_arm()` và `without_arm()` cho tay, `cut_patches()` và `without_patch()` cho mắt, miệng. Tay bên phải thì lật ảnh rồi cắt như tay trái, xem `oops`. Tay nằm trước thân thì dùng `cut_front_arm()`, xem `hero`.
3. Khai các lớp trong `RIGS` ở `Mascot.jsx`, thêm `inset`, tâm xoay và keyframes vào `mascot.css`. Tâm xoay của tay là vai, tính theo % của ảnh gốc.
4. Phóng to ít nhất 5 lần để soi chỗ cắt ở góc xoay xa nhất, trên cả nền sáng và nền tối.
