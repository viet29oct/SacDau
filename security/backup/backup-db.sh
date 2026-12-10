#!/usr/bin/env bash
# backup-db.sh: sao lưu và thử phục hồi DB Postgres của SacDau (container sacdau_postgres).
#
#   ./backup-db.sh                 tạo bản sao lưu mới, giữ 7 bản mới nhất
#   ./backup-db.sh restore-test    phục hồi bản mới nhất vào DB tạm, so số dòng, rồi xoá DB tạm
#   ./backup-db.sh list            liệt kê các bản sao lưu
#   COPY_TO=<thư mục> ./backup-db.sh   sao lưu rồi chép thêm 1 bản sang thư mục đó
#
# Bản sao lưu nằm NGOÀI repo (mặc định ~/sacdau-backups) vì có dữ liệu người dùng.
# Không commit, không gửi file .dump qua Zalo.
# Chạy được trong Git Bash trên Windows và trên Linux/WSL, cần Docker đang chạy.

set -euo pipefail
# Git Bash tự đổi đường dẫn dạng /abc thành C:/... khi gọi docker; tắt đi
export MSYS_NO_PATHCONV=1

CONTAINER="${CONTAINER:-sacdau_postgres}"
DB_USER="${DB_USER:-sacdau_user}"
DB_NAME="${DB_NAME:-sacdau}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/sacdau-backups}"
KEEP="${KEEP:-7}"
COPY_TO="${COPY_TO:-}"   # để trống thì không chép đi đâu
TEST_DB=sacdau_restore_test
TABLES=(users bookings)

die() { echo "LỖI: $*" >&2; exit 1; }

usage() {
  sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
}

check_docker() {
  command -v docker >/dev/null 2>&1 || die "không thấy lệnh docker. Bật Docker Desktop rồi chạy lại"
  local running
  running="$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)"
  [[ "$running" == true ]] || die "container $CONTAINER chưa chạy. Chạy: docker compose up -d postgres"
}

psql_in() {  # psql_in <db> <sql>: in kết quả gọn, không tiêu đề
  docker exec "$CONTAINER" psql -U "$DB_USER" -d "$1" -v ON_ERROR_STOP=1 -tAc "$2"
}

list_backups() {  # mới nhất trước; không có file nào thì không in gì
  ls -1t "$BACKUP_DIR"/sacdau_*.dump 2>/dev/null || true
}

do_backup() {
  check_docker
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR" 2>/dev/null || true

  local file tmp
  file="$BACKUP_DIR/sacdau_$(date +%Y%m%d_%H%M).dump"
  tmp="$file.part"
  echo "Sao lưu $DB_NAME từ $CONTAINER..."
  # Ghi ra .part trước: pg_dump lỗi giữa chừng thì không để lại bản dump hỏng trông như bản tốt
  if ! docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$tmp"; then
    rm -f "$tmp"
    die "pg_dump thất bại"
  fi
  [[ -s "$tmp" ]] || { rm -f "$tmp"; die "bản dump rỗng"; }
  # Đọc thử mục lục của bản dump để chắc file dùng được cho pg_restore
  if ! docker exec -i "$CONTAINER" pg_restore -l < "$tmp" > /dev/null; then
    rm -f "$tmp"
    die "bản dump không đọc được bằng pg_restore"
  fi
  mv -f "$tmp" "$file"
  echo "Đã lưu: $file ($(du -h "$file" | cut -f1))"

  # Giữ KEEP bản mới nhất
  local old
  old="$(list_backups | tail -n +"$((KEEP + 1))")"
  if [[ -n "$old" ]]; then
    echo "Xoá bản cũ (giữ $KEEP bản mới nhất):"
    while IFS= read -r f; do
      echo "  $f"
      rm -f -- "$f"
    done <<< "$old"
  fi
  echo "Hiện có $(list_backups | wc -l | tr -d ' ') bản trong $BACKUP_DIR"

  [[ -n "$COPY_TO" ]] && copy_offsite "$file"
  return 0
}

# Bản thứ hai ở nơi khác (vd thư mục OneDrive), để hỏng ổ laptop vẫn còn bản sao lưu.
# Cũng chỉ giữ KEEP bản mới nhất.
copy_offsite() {
  mkdir -p "$COPY_TO"
  cp -f -- "$1" "$COPY_TO/"
  echo "Đã chép sang: $COPY_TO/$(basename "$1")"
  ls -1t "$COPY_TO"/sacdau_*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while IFS= read -r f; do
    rm -f -- "$f"
  done
}

drop_test_db() {
  psql_in postgres "DROP DATABASE IF EXISTS $TEST_DB" > /dev/null 2>&1 || true
}

do_restore_test() {
  check_docker
  local latest
  latest="$(list_backups | head -n 1)"
  [[ -n "$latest" ]] || die "chưa có bản sao lưu nào trong $BACKUP_DIR. Chạy $0 trước"
  echo "Thử phục hồi: $latest"

  drop_test_db
  trap drop_test_db EXIT
  psql_in postgres "CREATE DATABASE $TEST_DB TEMPLATE template0" > /dev/null
  echo "Đã tạo DB tạm $TEST_DB"

  # pg_restore trả mã lỗi cả khi chỉ có cảnh báo (vd comment của extension PostGIS),
  # nên không dừng ở đây mà dựa vào phép so số dòng bên dưới.
  local rc=0
  docker exec -i "$CONTAINER" pg_restore -U "$DB_USER" -d "$TEST_DB" --no-owner --no-privileges < "$latest" || rc=$?
  [[ $rc -eq 0 ]] || echo "(pg_restore báo $rc, xem cảnh báo ở trên; kết quả thật ở bảng so sánh)"

  echo
  printf '%-10s %12s %16s %s\n' "Bảng" "$DB_NAME" "$TEST_DB" ""
  local ok=1 t live restored mark
  for t in "${TABLES[@]}"; do
    live="$(psql_in "$DB_NAME" "SELECT count(*) FROM $t")"
    restored="$(psql_in "$TEST_DB" "SELECT count(*) FROM $t" 2>/dev/null || echo "thiếu")"
    if [[ "$live" == "$restored" ]]; then mark="khớp"; else mark="KHÁC"; ok=0; fi
    printf '%-10s %12s %16s %s\n' "$t" "$live" "$restored" "$mark"
  done
  echo

  drop_test_db
  trap - EXIT
  echo "Đã xoá DB tạm $TEST_DB"

  if [[ $ok -eq 1 ]]; then
    echo "PHỤC HỒI THÀNH CÔNG: số dòng khớp với DB đang chạy"
  else
    # DB đang chạy có thể đã thêm dữ liệu sau lúc sao lưu; chạy backup rồi restore-test liền nhau để so
    echo "SỐ DÒNG KHÁC: nếu DB vừa có dữ liệu mới sau lúc sao lưu, chạy '$0' rồi '$0 restore-test' liền nhau"
    exit 1
  fi
}

case "${1:-backup}" in
  backup) do_backup ;;
  restore-test) do_restore_test ;;
  list) list_backups ;;
  -h|--help) usage ;;
  *) echo "Lệnh lạ: $1" >&2; usage >&2; exit 2 ;;
esac
