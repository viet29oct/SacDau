import { Link } from 'react-router-dom';
import SiteBar from '../components/SiteBar';
import '../styles/ops.css';
import '../styles/info.css';

// Tin mới nhất để trên cùng. Chỉ ghi thay đổi người dùng thấy được và đã vào main
const NEWS = [
  {
    date: '2026-12-29',
    title: 'Tự sửa thông tin và đổi mật khẩu',
    text: 'Bấm vào tên của bạn trên thanh menu để sửa họ tên, email hoặc đổi mật khẩu. Đổi mật khẩu xong, các máy khác đang đăng nhập sẽ bị đăng xuất.',
    link: ['/tai-khoan', 'Mở trang tài khoản'],
  },
  {
    date: '2026-12-24',
    title: 'Trợ lý trả lời được câu hỏi dài hơn',
    text: 'Trợ lý ở trang Tìm trạm và Trang của tôi nay dùng thêm AI cho các câu nhiều ý. Trợ lý chỉ trả lời, không giữ trụ hay bắt đầu sạc thay bạn.',
    link: ['/stations', 'Hỏi trợ lý ở trang Tìm trạm'],
  },
  {
    date: '2026-12-23',
    title: 'Giá theo ba khung giờ',
    text: 'Thấp điểm từ 0h đến 6h hằng ngày, cao điểm từ 17h30 đến 22h30 thứ 2 đến thứ 7, còn lại là giờ bình thường. Phiên kéo qua hai khung thì mỗi kWh tính theo giá lúc điện vào xe.',
    link: ['/ho-tro', 'Xem cách tính tiền'],
  },
  {
    date: '2026-12-23',
    title: 'Giữ trụ miễn phí 30 phút',
    text: 'Chọn cổng đang trống và giữ trước khi tới, không cần đặt cọc hay mã. Hết 30 phút chưa sạc thì cổng tự mở lại cho người khác.',
    link: ['/stations', 'Tìm trạm để giữ'],
  },
  {
    date: '2026-12-22',
    title: 'Sạc bằng mã QR, trả bằng ví',
    text: 'Nạp ví một lần rồi quét mã trên trụ để sạc. Chọn trước số tiền, trụ tự ngắt khi đủ và chỉ trừ theo số điện thực tế.',
    link: ['/gioi-thieu', 'Xem một lần sạc diễn ra thế nào'],
  },
];

const viDate = (iso) => iso.split('-').reverse().join('/');

export default function NewsPage() {
  return (
    <>
      <SiteBar />
      <main id="main" className="container app-main ops-page">
        <header className="ops-head">
          <h1 className="ops-title">Tin tức</h1>
          <p className="ops-lead">Những thay đổi mới trên SạcĐâu.</p>
        </header>

        <ul className="info-news">
          {NEWS.map((item) => (
            <li key={item.title}>
              <article className="ops-card ops-card--pad">
                <time className="info-date" dateTime={item.date}>
                  {viDate(item.date)}
                </time>
                <h2 className="ops-card__title">{item.title}</h2>
                <div className="info-text">
                  <p>{item.text}</p>
                  <p>
                    <Link to={item.link[0]} className="link">
                      {item.link[1]}
                    </Link>
                  </p>
                </div>
              </article>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
