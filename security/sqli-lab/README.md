# Case study SQL Injection (môn Web an toàn)

Minh chứng cho đề cương: **một endpoint cố ý để lỗi SQL Injection, khai thác được bằng `sqlmap`,
và cùng truy vấn đó khi tham số hoá thì không khai thác được.** Đây là mục "case study SQL Injection"
trong `docs/FEATURES.md` và `docs/ROADMAP.md` (phần Kiểm thử bảo mật).

## Vì sao tách riêng khỏi API SacDau

API thật (`backend/`) **không có lỗ hổng này**: mọi truy vấn đi qua `pg` với tham số `$1, $2`
(xem `docs/TECH_STACK.md` mục 3.4). Để chứng minh "SacDau đã vá" thì cần một ví dụ *chưa vá* đặt
cạnh bản *đã vá*, nên lab này đứng ngoài backend, chạy trên DB riêng với dữ liệu giả và chỉ nghe
`127.0.0.1`. Không bao giờ bật lab này trên máy thật hay production.

## Hai endpoint trong `lab.js`

| Endpoint | Cách viết truy vấn | Kết quả |
|---|---|---|
| `GET /vuln/stations?name=` | Nối thẳng chuỗi: `... name ILIKE '%${name}%'` | **Có lỗ hổng** |
| `GET /safe/stations?name=` | Tham số hoá: `... name ILIKE '%' \|\| $1 \|\| '%'`, giá trị qua `$1` | **An toàn** |

Hai endpoint chạy cùng một câu lệnh logic, chỉ khác cách truyền `name`, nên khác biệt duy nhất là
kỹ thuật phòng thủ.

## Chạy lại

Cần Docker Postgres của dự án đang chạy (`docker compose up -d`), Node như `backend/`, và `sqlmap`.

```bash
# 1. Mở lab (tạo DB sacdau_sqli_lab với dữ liệu giả, nghe 127.0.0.1:3999)
node security/sqli-lab/lab.js

# 2. Xem tận mắt lỗ hổng: payload UNION đọc bảng users của lab
curl "http://127.0.0.1:3999/vuln/stations?name=%25%27%20UNION%20SELECT%20id%2C%20email%2C%20role%20FROM%20users%20--%20"
#   -> trả về cả email/role trong bảng users (dữ liệu giả)
curl "http://127.0.0.1:3999/safe/stations?name=%25%27%20UNION%20SELECT%20id%2C%20email%2C%20role%20FROM%20users%20--%20"
#   -> [] : chuỗi được coi là dữ liệu tìm kiếm, không phải SQL

# 3. sqlmap tự dò (terminal khác). --batch tự trả lời mặc định
sqlmap -u "http://127.0.0.1:3999/vuln/stations?name=lab" --batch --dbms=postgresql --level=2 --risk=2 -p name --dump -T users -D public
sqlmap -u "http://127.0.0.1:3999/safe/stations?name=lab" --batch --dbms=postgresql --level=2 --risk=2 -p name

# 4. Xoá DB lab khi xong
node security/sqli-lab/lab.js --drop
```

## Kết quả đã lưu (`sqlmap-output/`)

- `ket-qua.txt` — tóm tắt: `/vuln` dính boolean-based blind, stacked queries, time-based blind và
  UNION query; `/safe` sqlmap kết luận *not injectable*.
- `dump-users-lab.csv` — bảng `users` của lab mà sqlmap lấy được qua `/vuln` (2 dòng, **dữ liệu giả**:
  `admin@lab.test`, `taixe@lab.test`; băm bcrypt của mật khẩu giả `gia-admin` / `gia-driver`).

## Cách vá (áp dụng trong toàn bộ API thật)

Luôn truyền giá trị người dùng qua tham số `$1, $2`, không nối chuỗi vào SQL. Những chỗ dùng
template string trong `backend/src/routes` / `services` chỉ ghép **mảnh SQL cố định viết trong code**
(tên cột, mệnh đề `WHERE` dựng sẵn), không bao giờ ghép dữ liệu từ request — dữ liệu luôn đi qua
mảng tham số thứ hai của `query(...)`.
