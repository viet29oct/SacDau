import { Link } from 'react-router-dom';
import SiteBar from '../components/SiteBar';
import '../styles/ops.css';
import '../styles/info.css';

const ROLES = [
  ['Tài xế', 'Tự đăng ký tài khoản, tìm trạm, giữ trụ, sạc và trả bằng ví.'],
  ['Đối tác mặt bằng', 'Quán cà phê, bãi xe có chỗ đặt trụ. Xem trạng thái cổng, phiên sạc và phần doanh thu được chia. Tài khoản do quản trị viên cấp.'],
  ['Quản trị viên', 'Quản lý trạm, tài khoản, bảng giá và báo cáo của cả mạng lưới.'],
];

export default function AboutPage() {
  return (
    <>
      <SiteBar />
      <main id="main" className="container app-main ops-page">
        <header className="ops-head">
          <h1 className="ops-title">Giới thiệu</h1>
          <p className="ops-lead">SạcĐâu giúp tài xế xe điện biết cổng nào đang trống, tới quét mã QR là sạc, tiền trừ vào ví theo số điện thực tế.</p>
        </header>

        <div className="app-split app-split--even">
          <section className="ops-card ops-card--pad">
            <h2 className="ops-card__title">Một lần sạc</h2>
            <div className="info-text">
              <ol>
                <li>Nạp tiền vào ví qua VNPay.</li>
                <li>Tìm trạm còn cổng trống. Muốn chắc chỗ thì giữ trụ miễn phí 30 phút.</li>
                <li>Quét mã QR trên trụ, cắm súng, chọn số tiền rồi bấm Bắt đầu sạc.</li>
                <li>Trụ tự ngắt khi đủ số tiền đã chọn. Rút súng để trả chỗ cho người sau.</li>
              </ol>
            </div>
          </section>

          <section className="ops-card ops-card--pad">
            <h2 className="ops-card__title">Trạm không cần người trực</h2>
            <div className="info-text">
              <p>Trụ chỉ cấp điện khi nhận lệnh từ hệ thống, nên trạm phục vụ được cả ngày. Trạng thái từng cổng do thiết bị ở trạm gửi lên và cập nhật liên tục trên bản đồ.</p>
              <p>Trụ tự ngắt điện khi quá nóng, gặp lỗi hoặc mất kết nối quá 10 phút.</p>
            </div>
          </section>
        </div>

        <section className="ops-card ops-card--pad">
          <h2 className="ops-card__title">Ai dùng SạcĐâu</h2>
          <dl className="rules">
            {ROLES.map(([role, text]) => (
              <div key={role}>
                <dt>{role}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="ops-card ops-card--pad">
          <h2 className="ops-card__title">Đây là đồ án sinh viên</h2>
          <div className="info-text">
            <p>SạcĐâu được làm cho các môn Ngôn ngữ kịch bản, Web an toàn, IoT và GIS. Trụ sạc là mạch ESP32 mô phỏng. Vị trí các trạm ở Bắc Ninh lấy từ OpenStreetMap, nhưng số cổng và phiên sạc là dữ liệu thử nghiệm.</p>
            <p>Thanh toán chạy trên cổng thử nghiệm của VNPay, không trừ tiền thật. Đừng nhập thông tin thẻ thật.</p>
          </div>
        </section>

        <div className="ops-actions ops-actions--start">
          <Link to="/stations" className="btn btn--primary">
            Tìm trạm
          </Link>
          <Link to="/ho-tro" className="btn">
            Câu hỏi thường gặp
          </Link>
        </div>
      </main>
    </>
  );
}
