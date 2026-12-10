// Sơ đồ tuyến: 4 việc tài xế làm, mỗi việc nối với phần hệ thống chạy phía sau nó.
// Thay cho hai mục cũ "Tính năng nổi bật" và "Quy trình hoạt động"; nội dung lấy từ chính hai mục đó.
const stops = [
  {
    title: 'Tìm trạm còn cổng trống',
    system: 'Bản đồ trạm',
    detail: 'Xem số cổng trống từng trạm, lọc theo bán kính quanh vị trí của bạn.',
  },
  {
    title: 'Đặt chỗ trước',
    system: 'Cọc qua VNPay',
    detail: 'Cổng được giữ 5 phút để bạn đặt cọc 20.000đ. Huỷ trước 2 giờ thì được hoàn cọc.',
  },
  {
    title: 'Check-in và sạc',
    system: 'Thiết bị ở cổng',
    detail: 'Đưa mã check-in cho quản lý trạm. Cổng báo trống, đang sạc hay lỗi ngay khi thiết bị gửi tin.',
  },
  {
    title: 'Thanh toán theo kWh',
    system: 'VNPay',
    detail: 'Tính tiền theo số kWh đo ở cổng, trừ tiền cọc, trả phần còn lại qua VNPay.',
  },
];

export default function RouteMap() {
  return (
    <section className="section" aria-labelledby="route-title">
      <div className="container">
        <div className="head head--split">
          <h2 id="route-title">Một tuyến, bốn điểm dừng.</h2>
          <p className="lead">Từ bản đồ trạm tới lúc thanh toán, mỗi bước có hệ thống chạy phía sau.</p>
        </div>

        <ol className="route" aria-label="Các bước sạc xe với SạcĐâu">
          {stops.map((s) => (
            <li key={s.title} className="route__stop">
              <h3 className="route__title">{s.title}</h3>
              <div className="route__sys">
                <p className="route__caption">{s.system}</p>
                <p>{s.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
