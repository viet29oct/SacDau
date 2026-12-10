# HTTPS cho SacDau — Bài 2.1 môn Web an toàn

Demo: **sáng thứ 5, 10/12/2026**. Đề bắt buộc: cài SSL bằng Let's Encrypt, cấu hình virtual host HTTPS, nộp báo cáo kèm kết quả SSL Labs (thiếu kết quả SSL Labs: trừ 5 điểm).

Việc của từng người nằm trong GitHub Issue (nhãn `mon:web-an-toan`). File này là phần chung cả nhóm cần biết.

| Người | Issue | Phần việc |
|---|---|---|
| Việt | [#16](https://github.com/viet29oct/SacDau/issues/16) Hạ tầng HTTPS trên laptop | WSL, nginx, certbot, Cloudflare Tunnel, sửa backend, VNPay, `npm audit`, bảng đối chiếu |
| Phi | [#17](https://github.com/viet29oct/SacDau/issues/17) Script tự động hoá + kiểm thử từ ngoài | `deploy-ssl.sh`, `backup-db.sh` (gửi qua Zalo), log `openssl`/`curl` |
| Huấn | [#18](https://github.com/viet29oct/SacDau/issues/18) Ảnh chụp + ghép báo cáo | SSL Labs, securityheaders, kiểm tra trình duyệt, ghép `.docx` |

## Mốc thời gian

| Khi nào | Việc |
|---|---|
| Tối thứ 3 (8/12) | Việt gửi Huấn khung báo cáo + danh sách ảnh. Phi bắt đầu viết script |
| **12h thứ 4 (9/12)** | Domain chạy HTTPS. Việt báo trong nhóm, gửi log certbot/vhost/dry-run |
| Chiều thứ 4 | Phi chạy `openssl`/`curl` từ máy mình. Huấn chụp ảnh |
| **21h thứ 4** | Huấn gửi báo cáo đã ghép. Phi gửi script |
| Tối thứ 4 | Chạy thử trọn kịch bản demo trên domain, backup DB |
| Sáng thứ 5 | Demo. Laptop Việt + 4G dự phòng |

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
            Cloudflare                                laptop Việt)     Let's Encrypt
```

- Tất cả chạy trên laptop Việt. Laptop không có IP công khai, nên Cloudflare Tunnel mở kết nối ra ngoài, không cần mở cổng router.
- Chứng chỉ Let's Encrypt xin bằng **certbot, xác thực DNS-01** (plugin `certbot-dns-cloudflare` tự tạo bản ghi TXT qua API token). Không cần Let's Encrypt gọi vào cổng 80 như HTTP-01.
- cloudflared gọi nginx bằng HTTPS và **kiểm tra chứng chỉ Let's Encrypt** (`originServerName` trong `cloudflared/config.example.yml`). Hai chặng đều mã hoá.
- Ubuntu chạy trong WSL (không phải máy ảo VirtualBox), nên lệnh và đường dẫn giống server Linux thật: `/etc/nginx/sites-available/`, `certbot.timer`.

**Khi viết báo cáo phải nói rõ:** SSL Labs và trình duyệt thấy chứng chỉ **ở phía Cloudflare**. Chứng chỉ Let's Encrypt do certbot cấp nằm ở **máy gốc**, chứng minh bằng `openssl s_client -connect 127.0.0.1:443 -servername nguyenserovtrongviet.id.vn` chạy trên laptop Việt.

## File trong thư mục này

| File | Đặt ở đâu trên Ubuntu | Ai |
|---|---|---|
| `nginx/sacdau.conf` | `/etc/nginx/sites-available/sacdau`, symlink sang `sites-enabled/` | Việt (bản nháp đã có) |
| `nginx/sacdau-ssl.conf` | `/etc/nginx/snippets/sacdau-ssl.conf` | Việt (bản nháp đã có) |
| `cloudflared/config.example.yml` | `/etc/cloudflared/config.yml` (điền `<TUNNEL_ID>`) | Việt |
| `deploy-ssl.sh` | chạy trên Ubuntu bằng `sudo` | Phi |
| `../backup/backup-db.sh` | chạy trên laptop | Phi |

Đã có sẵn trong vhost: chuyển 80 → 443, HSTS, CSP (giống Caddyfile cũ), chặn iframe, `server_tokens off`, TLS 1.2/1.3, từ chối tên miền lạ, rate-limit `20 r/s` cho API, lấy IP thật từ `CF-Connecting-IP`.

## Luật chung

- **Secret không đi đâu cả**: API token Cloudflare, file `<TUNNEL_ID>.json`, `cert.pem` của cloudflared, `privkey.pem`, `.env`. Không commit, không gửi Zalo. Ảnh/log có secret thì che hoặc xoá dòng đó trước khi gửi.
- Log và ảnh gửi qua nhóm Zalo, **không commit vào repo** (ảnh dễ vượt 1 MB, CI chặn; log certbot có email).
- Phi và Huấn không cần clone repo: đọc issue và file này trên GitHub, gửi kết quả qua Zalo. Việt commit vào repo.
- Chỉ quét (ZAP, SSL Labs…) vào domain của nhóm.

## Giữ chạy tới buổi demo (laptop Việt)

Một lệnh bật cái nào đang tắt rồi kiểm tra 11 mục (máy không tự ngủ, Docker, backend, nginx, cloudflared, 3 tên miền):

```powershell
powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1             # bật + kiểm tra
powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1 -CheckOnly  # chỉ kiểm tra
```

- Backend chạy trong cửa sổ PowerShell riêng tên **"SacDau backend - KHONG DONG"**: đóng cửa sổ là API chết.
- Ubuntu WSL tắt khi không còn tiến trình `wsl.exe` nào, kéo theo nginx và tunnel. Script bật một `wsl.exe ... sleep infinity` ẩn để giữ nó sống; khởi động lại máy thì chạy lại script.
- Máy đã đặt không ngủ khi cắm sạc (`powercfg /change standby-timeout-ac 0`, `hibernate-timeout-ac 0`). Sau môn học trả lại: `standby-timeout-ac 15`, `hibernate-timeout-ac 180`.
- Không gập màn hình nếu Windows đặt "gập máy = ngủ". Tắt tự khởi động lại của Windows Update: *Settings → Windows Update → Pause updates*.
