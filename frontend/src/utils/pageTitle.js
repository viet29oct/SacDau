// Tiêu đề tab trình duyệt, tên lấy theo mục trong Navbar để tab và menu gọi giống nhau
const TITLES = {
  '/login': 'Đăng nhập',
  '/register': 'Đăng ký',
  '/gioi-thieu': 'Giới thiệu',
  '/tin-tuc': 'Tin tức',
  '/ho-tro': 'Hỗ trợ',
  '/payment-result': 'Kết quả thanh toán',
  '/driver-dashboard': 'Trang của tôi',
  '/sac': 'Sạc',
  '/vi': 'Ví',
  '/lich-su': 'Lịch sử',
  '/tai-khoan': 'Tài khoản của tôi',
  '/admin/users': 'Tài khoản',
  '/admin/stations': 'Trạm & cổng',
  '/reports': 'Báo cáo',
};

function portCode(path) {
  try {
    return decodeURIComponent(path.slice('/sac/'.length));
  } catch {
    return '';
  }
}

function pageName(path, role) {
  if (path === '/stations') return role === 'driver' ? 'Tìm trạm' : 'Bản đồ trạm';
  if (path === '/station-dashboard') return role === 'admin' ? 'Vận hành trạm' : 'Quản lý trạm';
  if (path.startsWith('/sac/')) return `Sạc ${portCode(path).toUpperCase()}`.trim();
  return TITLES[path] ?? 'Không tìm thấy trang';
}

// null = trang chủ, giữ tiêu đề trong index.html
export function pageTitle(pathname, role) {
  // React Router không phân biệt hoa thường: /VI vẫn ra trang Ví
  const path = pathname.replace(/\/+$/, '').toLowerCase();
  return path === '' ? null : `${pageName(path, role)} · SạcĐâu`;
}
