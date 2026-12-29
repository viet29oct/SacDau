// Lọc danh sách phiên ở trang Lịch sử và Vận hành trạm. Mỗi field là một ô chọn trong bộ lọc:
// { name, label, options: [{ value, label, test(session) }] }. Khoảng ngày thì trang nào cũng có.
const vnDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });

export const NO_FILTER = { from: '', to: '' };

export function matchesFilter(session, filter, fields) {
  for (const f of fields) {
    const picked = f.options.find((o) => o.value === filter[f.name]);
    if (picked && !picked.test(session)) return false;
  }
  if (!filter.from && !filter.to) return true;
  if (!session.startedAt) return false;
  const day = vnDay.format(new Date(session.startedAt));
  return (!filter.from || day >= filter.from) && (!filter.to || day <= filter.to);
}
