export const ROLE_LABEL = { driver: 'Tài xế', owner: 'Quản lý trạm', admin: 'Quản trị viên' };

const DASHBOARD_BY_ROLE = {
  driver: '/driver-dashboard',
  owner: '/station-dashboard',
  admin: '/reports',
};

export function dashboardPathForRole(role) {
  return DASHBOARD_BY_ROLE[role] ?? '/';
}

// Trang quay lại sau khi đăng nhập/đăng ký. ProtectedRoute gửi kèm `roles` của trang: người vừa đăng xuất
// để lại `from` của họ, người đăng nhập sau khác vai trò thì về trang của mình thay vì bị đẩy ra '/'.
export function afterAuthPath(state, role) {
  const from = state?.from;
  if (!from || (state.roles && !state.roles.includes(role))) return dashboardPathForRole(role);
  return `${from.pathname}${from.search ?? ''}`;
}
