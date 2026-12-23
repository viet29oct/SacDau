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

## Các lớp của `hello`

Mọi lớp cùng khung 320x320 nên chồng lên nhau là khớp, không cần căn. Thứ tự từ sau ra trước:

| File | Là gì |
|---|---|
| `hello-arm.webp` | Tay vẫy, nằm sau thân. Có thêm một đoạn khuất trong thân để xoay không hở |
| `hello-body.webp` | Thân, mắt mở, tay phải, chân. Đã bỏ tay vẫy và miệng |
| `hello-mouth.webp` | Miệng. Tư thế `hello` để yên, tách sẵn cho lúc nói chuyện |
| `hello-blink.webp` | Mắt nhắm lấy từ ảnh `sleepy`, kèm da che mắt mở. Bình thường ẩn |

Tâm xoay của tay là vai, điểm (90, 154) trên ảnh gốc. Đổi điểm này thì sửa cả `transform-origin` của `.mascot__layer--arm`.

## Thêm tư thế

1. Mở ảnh gốc phóng to, ghi toạ độ mép thân, vai, mắt, miệng. Các tư thế vẽ lệch và khác cỡ nhau (`hello` nhỏ hơn `sleepy` khoảng 6%), nên không dùng lại toạ độ của `hello`.
2. Thêm toạ độ và lời gọi `write('<tư thế>-<lớp>', …)` vào `main()`. `ellipse()` và `skin()` dùng lại được cho mắt và miệng.
3. Khai các lớp trong `RIGS` ở `Mascot.jsx`, thêm keyframes vào `mascot.css`.
4. Phóng to ít nhất 5 lần để soi chỗ cắt ở góc xoay xa nhất, trên cả nền sáng và nền tối.

`thinking` có tay đè lên thân, không tách tay được bằng cách này.
