# HTTPS cho SacDau

Bản demo chạy HTTPS trên một laptop không có IP công khai, dùng nginx, chứng chỉ Let's Encrypt và Cloudflare Tunnel. Làm cho môn Web an toàn, tháng 12/2026.

## Địa chỉ

| | |
|---|---|
| `https://nguyenserovtrongviet.id.vn` | frontend |
| `https://api.nguyenserovtrongviet.id.vn` | API, WebSocket `wss://api.…/ws` |
| `https://www.nguyenserovtrongviet.id.vn` | chuyển về tên chính |

## Cách chạy

```
Trình duyệt ──HTTPS──> Cloudflare ──tunnel──> cloudflared ──HTTPS──> nginx :443 ──> /var/www/sacdau (frontend)
            chứng chỉ             (WAF, rate-limit)   (Ubuntu WSL,     chứng chỉ        └──> 127.0.0.1:3000 (backend)
            Cloudflare                                máy chủ demo)    Let's Encrypt
```

- Tất cả chạy trên một laptop. Laptop không có IP công khai, nên Cloudflare Tunnel mở kết nối ra ngoài, không cần mở cổng router.
- Chứng chỉ Let's Encrypt xin bằng **certbot, xác thực DNS-01** (plugin `certbot-dns-cloudflare` tự tạo bản ghi TXT qua API token). Không cần Let's Encrypt gọi vào cổng 80 như HTTP-01.
- cloudflared gọi nginx bằng HTTPS và **kiểm tra chứng chỉ Let's Encrypt** (`originServerName` trong `cloudflared/config.example.yml`). Hai chặng đều mã hoá.
- Ubuntu chạy trong WSL (không phải máy ảo VirtualBox), nên lệnh và đường dẫn giống server Linux thật: `/etc/nginx/sites-available/`, `certbot.timer`.

**Lưu ý khi kiểm tra:** SSL Labs và trình duyệt thấy chứng chỉ **ở phía Cloudflare**. Chứng chỉ Let's Encrypt do certbot cấp nằm ở **máy gốc**, chứng minh bằng `openssl s_client -connect 127.0.0.1:443 -servername nguyenserovtrongviet.id.vn` chạy trên máy đó.

## File trong thư mục này

| File | Đặt ở đâu trên Ubuntu |
|---|---|
| `nginx/sacdau.conf` | `/etc/nginx/sites-available/sacdau`, symlink sang `sites-enabled/` |
| `nginx/sacdau-ssl.conf` | `/etc/nginx/snippets/sacdau-ssl.conf` |
| `cloudflared/config.example.yml` | `/etc/cloudflared/config.yml` (điền `<TUNNEL_ID>`) |
| `deploy-ssl.sh` | chạy trên Ubuntu bằng `sudo` |
| `../backup/backup-db.sh` | chạy trên laptop |

Đã có sẵn trong vhost: chuyển 80 → 443, HSTS, CSP (giống Caddyfile cũ), chặn iframe, `server_tokens off`, TLS 1.2/1.3, từ chối tên miền lạ, rate-limit `20 r/s` cho API, lấy IP thật từ `CF-Connecting-IP`.

## Bí mật

Không commit API token Cloudflare, file `<TUNNEL_ID>.json`, `cert.pem` của cloudflared, `privkey.pem`, `.env`. Log certbot có email nên cũng không commit. Chỉ quét (ZAP, SSL Labs…) vào domain của nhóm.

## Bật và kiểm tra bản demo

Một lệnh bật cái nào đang tắt rồi kiểm tra 11 mục (máy không tự ngủ, Docker, backend, nginx, cloudflared, 3 tên miền):

```powershell
powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1             # bật + kiểm tra
powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1 -CheckOnly  # chỉ kiểm tra
```

- Backend chạy trong cửa sổ PowerShell riêng tên **"SacDau backend - KHONG DONG"**: đóng cửa sổ là API chết.
- Ubuntu WSL tắt khi không còn tiến trình `wsl.exe` nào, kéo theo nginx và tunnel. Script bật một `wsl.exe ... sleep infinity` ẩn để giữ nó sống; khởi động lại máy thì chạy lại script.
- Máy đã đặt không ngủ khi cắm sạc (`powercfg /change standby-timeout-ac 0`, `hibernate-timeout-ac 0`). Sau môn học trả lại: `standby-timeout-ac 15`, `hibernate-timeout-ac 180`.
- Không gập màn hình nếu Windows đặt "gập máy = ngủ". Tắt tự khởi động lại của Windows Update: *Settings → Windows Update → Pause updates*.
