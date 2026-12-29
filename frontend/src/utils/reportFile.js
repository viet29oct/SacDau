import { buildXlsx, downloadFile } from './xlsx';

const viDate = (d) => d.split('-').reverse().join('/');
const row = (...cells) => ({ cells });
const boldRow = (...cells) => ({ cells, bold: true });

// Xuất đúng khoảng ngày và vai trò đang xem trên trang Báo cáo, đủ mọi trạm kể cả khi bảng đang thu gọn
export function downloadReport({ revenue, stations, usage, hours, range, isAdmin, shares }) {
  const kwhTotal = Math.round(stations.reduce((sum, s) => sum + s.energyKwh, 0) * 1000) / 1000;
  const money = {
    name: 'Doanh thu',
    widths: [34, 18, 18, 18, 18, 20],
    rows: [
      boldRow(isAdmin ? 'Báo cáo doanh thu SạcĐâu' : 'Báo cáo doanh thu đối tác SạcĐâu'),
      row('Từ ngày', viDate(range.from)),
      row('Đến ngày', viDate(range.to)),
      row(),
      ...(isAdmin ? [] : [boldRow('Bạn được nhận (đ)', revenue.partnerShare)]),
      row('Tổng doanh thu (đ)', revenue.totalRevenue),
      row('Tiền điện (đ)', revenue.totalRevenue - revenue.idleFees),
      row('Phí chiếm chỗ (đ)', revenue.idleFees),
      ...(isAdmin ? [row('Phần đối tác (đ)', revenue.partnerShare)] : []),
      row('Phần công ty (đ)', revenue.companyShare),
      row('Số phiên', revenue.totalSessions),
      ...(isAdmin ? [row('Điện công ty chịu (kWh)', revenue.unbilledEnergyKwh), row('Tiền nạp ví (đ)', revenue.walletTopups)] : []),
      row(),
      boldRow('Trạm', 'Điện năng (kWh)', 'Doanh thu (đ)', 'Phần đối tác (đ)', 'Phần công ty (đ)', ...(isAdmin ? [] : ['Mức chia hiện tại (%)'])),
      ...stations.map((s) =>
        row(s.stationName, s.energyKwh, s.revenue, s.partnerShare, s.companyShare, ...(isAdmin ? [] : [shares[s.stationId] ?? null])),
      ),
      boldRow('Tổng', kwhTotal, revenue.totalRevenue, revenue.partnerShare, revenue.companyShare),
      row(),
      row('Phần đối tác = tiền điện của từng phiên × mức chia lưu lúc phiên bắt đầu. Phí chiếm chỗ không chia.'),
    ],
  };
  const usageSheet = {
    name: 'Lượt sạc',
    widths: [34, 14],
    rows: [
      boldRow('Trạm', 'Số lượt sạc'),
      ...usage.map((s) => row(s.stationName, s.count)),
      row(),
      boldRow('Giờ bắt đầu phiên', 'Số lượt sạc'),
      ...hours.map((h) => row(`${h.hour}h`, h.count)),
    ],
  };
  downloadFile(buildXlsx([money, usageSheet]), `bao-cao-sacdau_${range.from}_${range.to}.xlsx`);
}
