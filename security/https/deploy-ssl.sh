#!/usr/bin/env bash
# deploy-ssl.sh: cài nginx + chứng chỉ Let's Encrypt (certbot, DNS-01 qua Cloudflare) cho SacDau.
# Làm lại tự động các bước dựng HTTPS bằng tay (issue #16 mục 4, 5).
#
#   sudo ./deploy-ssl.sh             xin chứng chỉ thật
#   sudo ./deploy-ssl.sh --staging   thử với Let's Encrypt staging, không tốn hạn mức
#
# Chạy lại nhiều lần được: chứng chỉ còn hạn thì không xin lại, file nginx được chép đè,
# cấu hình mới mà `nginx -t` báo lỗi thì trả lại cấu hình cũ, không reload.
# Log: /var/log/sacdau-deploy-ssl.log

set -euo pipefail

DOMAIN=nguyenserovtrongviet.id.vn
EMAIL="${EMAIL:-}"                       # email nhận thông báo hết hạn của Let's Encrypt, bắt buộc
CF_INI="${CF_INI:-/root/.secrets/cloudflare.ini}"   # API token Cloudflare (quyền Zone:DNS:Edit), chmod 600
SRC_DIR="$(dirname "$(readlink -f "$0")")"   # thư mục chứa nginx/

# Đổi được qua biến môi trường để chạy thử trong thư mục tạm, bình thường để nguyên
NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
LE_DIR="${LE_DIR:-/etc/letsencrypt}"
LOG_FILE="${LOG_FILE:-/var/log/sacdau-deploy-ssl.log}"

STAGING=0

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --staging) STAGING=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Tham số lạ: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

step() { echo; echo "==> [$(date '+%F %T')] $*"; }
die()  { echo "LỖI: $*" >&2; exit 1; }

# --- Kiểm tra trước khi đụng vào máy ----------------------------------------
[[ $EUID -eq 0 ]] || die "phải chạy bằng root: sudo $0 $*"
[[ -n "$EMAIL" ]] || die "chưa có EMAIL. Chạy: sudo EMAIL=ban@vidu.com $0 $*"
[[ -f "$CF_INI" ]] || die "không thấy $CF_INI (file chứa dns_cloudflare_api_token)"
perm="$(stat -c %a "$CF_INI")"
[[ "$perm" == 600 ]] || die "$CF_INI đang có quyền $perm, phải là 600: sudo chmod 600 $CF_INI"
for f in sacdau.conf sacdau-ssl.conf; do
  [[ -f "$SRC_DIR/nginx/$f" ]] || die "thiếu $SRC_DIR/nginx/$f"
done

# Từ đây mọi output vừa hiện ra màn hình vừa ghi vào log
mkdir -p "$(dirname "$LOG_FILE")"
exec > >(tee -a "$LOG_FILE") 2>&1
trap 'echo "LỖI ở dòng $LINENO: $BASH_COMMAND" >&2' ERR

echo
echo "################ deploy-ssl.sh $(date '+%F %T') ################"
echo "Domain: $DOMAIN, api.$DOMAIN, www.$DOMAIN"
[[ $STAGING -eq 1 ]] && echo "Chế độ: STAGING (chứng chỉ thử, trình duyệt sẽ không tin)"

# --- 1. Cài gói -------------------------------------------------------------
step "1/5 Cài nginx, certbot, plugin DNS Cloudflare"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q nginx certbot python3-certbot-dns-cloudflare

# --- 2. Xin chứng chỉ -------------------------------------------------------
step "2/5 Xin chứng chỉ Let's Encrypt (DNS-01)"
certbot_args=(
  certonly
  --dns-cloudflare
  --dns-cloudflare-credentials "$CF_INI"
  --dns-cloudflare-propagation-seconds 30
  --cert-name "$DOMAIN"
  -d "$DOMAIN" -d "api.$DOMAIN" -d "www.$DOMAIN"
  --non-interactive --agree-tos -m "$EMAIL" --no-eff-email
  --keep-until-expiring
  --deploy-hook "systemctl reload nginx"
)

# Đổi qua lại staging <-> thật: --keep-until-expiring sẽ giữ nguyên chứng chỉ cũ còn hạn,
# nên phải ép xin lại cho đúng loại.
current="$LE_DIR/live/$DOMAIN/cert.pem"
if [[ -f "$current" ]]; then
  if openssl x509 -in "$current" -noout -issuer | grep -qi staging; then
    is_staging_cert=1
  else
    is_staging_cert=0
  fi
  if [[ $STAGING -eq 0 && $is_staging_cert -eq 1 ]]; then
    echo "Chứng chỉ hiện có là bản staging -> xin lại bản thật"
    certbot_args+=(--force-renewal)
  elif [[ $STAGING -eq 1 && $is_staging_cert -eq 0 ]]; then
    echo "Chứng chỉ hiện có là bản thật -> thay bằng bản staging theo yêu cầu --staging"
    certbot_args+=(--force-renewal --break-my-certs)
  fi
fi
[[ $STAGING -eq 1 ]] && certbot_args+=(--test-cert)

certbot "${certbot_args[@]}"

# --- 3. Chép cấu hình nginx --------------------------------------------------
step "3/5 Chép vhost nginx"
backup_dir="$(mktemp -d)"
restore_nginx() {
  echo "Trả lại cấu hình nginx cũ"
  for f in snippets/sacdau-ssl.conf sites-available/sacdau; do
    if [[ -f "$backup_dir/$f" ]]; then
      cp -p "$backup_dir/$f" "$NGINX_DIR/$f"
    else
      rm -f "$NGINX_DIR/$f"
    fi
  done
  [[ -e "$backup_dir/default.link" ]] && ln -sfn "$NGINX_DIR/sites-available/default" "$NGINX_DIR/sites-enabled/default"
  return 0
}

mkdir -p "$NGINX_DIR/snippets" "$NGINX_DIR/sites-available" "$NGINX_DIR/sites-enabled" \
  "$backup_dir/snippets" "$backup_dir/sites-available"
[[ -f "$NGINX_DIR/snippets/sacdau-ssl.conf" ]] && cp -p "$NGINX_DIR/snippets/sacdau-ssl.conf" "$backup_dir/snippets/"
[[ -f "$NGINX_DIR/sites-available/sacdau" ]] && cp -p "$NGINX_DIR/sites-available/sacdau" "$backup_dir/sites-available/"
[[ -e "$NGINX_DIR/sites-enabled/default" ]] && touch "$backup_dir/default.link"

install -m 644 "$SRC_DIR/nginx/sacdau-ssl.conf" "$NGINX_DIR/snippets/sacdau-ssl.conf"
install -m 644 "$SRC_DIR/nginx/sacdau.conf" "$NGINX_DIR/sites-available/sacdau"
# File soạn trên Windows có thể mang CRLF, nginx đọc được nhưng giữ cho sạch
sed -i 's/\r$//' "$NGINX_DIR/snippets/sacdau-ssl.conf" "$NGINX_DIR/sites-available/sacdau"
ln -sfn "$NGINX_DIR/sites-available/sacdau" "$NGINX_DIR/sites-enabled/sacdau"
rm -f "$NGINX_DIR/sites-enabled/default"
echo "Đã chép: snippets/sacdau-ssl.conf, sites-available/sacdau (+ symlink), bỏ site default"

# --- 4. Kiểm tra rồi mới reload ----------------------------------------------
step "4/5 Kiểm tra cấu hình nginx"
if ! nginx -t; then
  restore_nginx
  rm -rf "$backup_dir"
  die "nginx -t báo lỗi, KHÔNG reload. Sửa file trong $SRC_DIR/nginx/ rồi chạy lại"
fi
rm -rf "$backup_dir"
systemctl enable nginx >/dev/null 2>&1 || true
# reload-or-restart: nginx đang tắt thì bật lên, đang chạy thì reload không ngắt kết nối
systemctl reload-or-restart nginx
echo "nginx đã nạp cấu hình mới"

# --- 5. Kiểm tra gia hạn tự động ----------------------------------------------
step "5/5 Thử gia hạn (dry-run) và liệt kê chứng chỉ"
certbot renew --dry-run --cert-name "$DOMAIN"
certbot certificates --cert-name "$DOMAIN"
systemctl list-timers certbot.timer --no-pager 2>/dev/null || echo "(không thấy certbot.timer, kiểm tra systemd trong WSL)"

echo
echo "XONG $(date '+%F %T'). Log đầy đủ: $LOG_FILE"
