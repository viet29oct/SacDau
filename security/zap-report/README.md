# Quét OWASP ZAP

ZAP 2.17.1, chạy ngày 2026-12-31 trên máy local. Kết quả mở bằng trình duyệt: `api-driver-*.html`, `api-admin-*.html`, `frontend-*.html` (bản `.json` cùng tên để xử lý bằng máy).

| Lượt quét | Cách quét | Kết quả |
|---|---|---|
| API, tài khoản tài xế | chủ động (`zap-api-scan.py`), 51 địa chỉ | 0 High, 0 Medium, 1 Low |
| API, tài khoản admin | như trên | 0 High, 0 Medium, 0 Low |
| Frontend | thụ động (`zap-baseline.py`) | 0 High, 2 Medium |

Nhận xét từng cảnh báo ở `security/BAO_CAO_BAO_MAT.md` mục 2.3.

## Cách chạy lại

`scan-target.js` chạy code thật của `backend/` ở cổng 3100 với DB riêng `sacdau_scan`, dữ liệu giả, không nối MQTT, VNPay, Gemini, Turnstile. **Không trỏ ZAP vào domain demo hay DB dev**: ZAP gửi hàng nghìn request tấn công và tạo dữ liệu rác.

```bash
# Git Bash ở thư mục gốc repo, Docker đang chạy. Z là thư mục ngoài repo để ghi token
export MSYS_NO_PATHCONV=1
Z="C:/Temp/zap"; mkdir -p "$Z"
node security/zap-report/scan-target.js "$Z"        # để chạy, mở terminal khác cho lệnh dưới

for r in driver admin; do
  docker run --rm -v "$Z:/zap/wrk:rw" \
    -e "ZAP_AUTH_HEADER_VALUE=Bearer $(cat "$Z/token-$r.txt")" -e ZAP_AUTH_HEADER_SITE=host.docker.internal \
    ghcr.io/zaproxy/zaproxy:stable zap-api-scan.py -t openapi.json -f openapi -J api-$r.json -r api-$r.html -I
done

node security/zap-report/scan-target.js --drop      # tắt server trước, rồi xoá DB
```

Frontend: build rồi phục vụ `frontend/dist` bằng `nginx:1.27-alpine` với các dòng `add_header` lấy từ `security/https/nginx/sacdau.conf`, sau đó chạy `zap-baseline.py -t http://host.docker.internal:<cổng>`.

## Giới hạn

- `/auth/login`, đổi mật khẩu và trợ lý AI bị rate limit chặn sau 10 lần (trợ lý không có key Gemini nên trả `503`), nên ZAP chỉ thử được ít payload ở đó.
- ZAP không hiểu nghiệp vụ. Phân quyền, IDOR, cộng ví 2 lần dựa vào test tự động trong `backend/tests/`.
- Không quét HTTPS, Cloudflare và WebSocket.
