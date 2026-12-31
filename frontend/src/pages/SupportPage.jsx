import { Link } from 'react-router-dom';
import SiteBar from '../components/SiteBar';
import '../styles/ops.css';
import '../styles/info.css';

// Câu trả lời rút từ backend/knowledge/*.md (tài liệu của trợ lý). Đổi luật ở đó thì sửa cả ở đây.
// Không ghi số tiền: giá do admin đổi được, đã có ở trang chủ và trang sạc
const TOPICS = [
  {
    title: 'Sạc xe',
    items: [
      ['Không quét được mã QR thì làm sao?', 'Đăng nhập, mở mục Sạc rồi nhập mã cổng in trên trụ, ví dụ ST01-1. Thấy mã QR bị dán đè hoặc dẫn tới tên miền lạ thì đừng thanh toán.'],
      ['Bấm Bắt đầu sạc mà chưa có điện?', 'Bạn có 2 phút để cắm súng. Quá thời gian đó, hoặc trụ không phản hồi, phiên tự huỷ và không trừ tiền. Hãy thử lại hoặc đổi cổng khác.'],
      ['Tắt màn hình thì xe còn sạc không?', 'Còn. Trụ vẫn sạc và tự ngắt khi đủ mức đã chọn. Cảnh báo pin đầy chỉ hiện khi đang mở trang sạc, nên nhớ quay lại kiểm tra.'],
      ['Muốn dừng giữa chừng?', 'Bấm Dừng trên trang sạc hoặc rút súng. Tiền tính theo số điện đã sạc tới lúc đó.'],
    ],
  },
  {
    title: 'Ví và chi phí',
    items: [
      ['Đã trả qua VNPay mà ví chưa có tiền?', 'Tiền vào ví khi VNPay xác nhận, thường mất ít phút. Hãy tải lại trang Ví và đừng thanh toán lại ngay. Xác nhận tới muộn thì tiền vẫn được cộng, và chỉ cộng một lần.'],
      ['Giá sạc tính thế nào?', 'Theo số kWh vào xe, công suất của cổng và khung giờ. Cao điểm từ 17h30 đến 22h30 thứ 2 đến thứ 7, thấp điểm từ 0h đến 6h hằng ngày.'],
      ['Phí chiếm chỗ là gì?', 'Sạc xong bạn có 15 phút để rút súng. Sau đó phí tính theo từng phút, có mức trần cho mỗi phiên. Trụ lỗi hoặc mất kết nối thì không tính phí này.'],
      ['Có rút tiền khỏi ví được không?', 'Hiện chưa. Số dư chỉ dùng để trả tiền sạc, nên hãy nạp vừa đủ dùng.'],
    ],
  },
  {
    title: 'Giữ trụ',
    items: [
      ['Có phải giữ trụ trước không?', 'Không. Cổng đang trống thì tới quét mã là sạc được. Giữ trụ miễn phí 30 phút, mỗi người giữ một trụ.'],
      ['Tới muộn thì sao?', 'Hết 30 phút lượt giữ tự hết hạn, bạn không mất tiền. Cổng còn trống thì vẫn sạc hoặc giữ lại được.'],
      ['Vì sao tôi không giữ trụ được nữa?', 'Giữ mà không sạc tổng cộng 90 phút trong 24 giờ thì tạm thời không giữ thêm được. Bạn vẫn tới quét mã để sạc bình thường.'],
    ],
  },
  {
    title: 'Tài khoản và sự cố',
    items: [
      ['Quên mật khẩu thì làm sao?', 'Hiện chưa có chức năng lấy lại mật khẩu qua email. Còn đăng nhập ở máy nào thì vẫn dùng được trên máy đó, nhưng đổi mật khẩu cần nhập mật khẩu hiện tại.'],
      ['Trụ báo lỗi hoặc mất điện khi đang sạc?', 'Bạn chỉ trả phần điện hệ thống đã ghi nhận. Hãy rút súng và đổi sang trụ khác.'],
      ['Không rút được súng?', 'Đừng cố giật. Bấm Dừng trên trang sạc, chờ trụ ngắt điện rồi rút lại.'],
    ],
  },
];

export default function SupportPage() {
  return (
    <>
      <SiteBar />
      <main id="main" className="container app-main ops-page">
        <header className="ops-head">
          <h1 className="ops-title">Hỗ trợ</h1>
          <p className="ops-lead">Câu trả lời cho những việc hay gặp khi sạc, nạp ví và giữ trụ.</p>
        </header>

        <p className="ops-banner ops-banner--warn">Trụ có khói, cháy hoặc rò điện: tránh xa và gọi cứu hoả 114. Trạm không có nhân viên trực.</p>

        <div className="app-split app-split--even">
          {TOPICS.map((topic) => (
            <section key={topic.title} className="ops-card ops-card--pad">
              <h2 className="ops-card__title">{topic.title}</h2>
              <div className="info-faq">
                {topic.items.map(([question, answer]) => (
                  <details key={question}>
                    <summary>{question}</summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </section>
          ))}
        </div>

        <section className="ops-card ops-card--pad">
          <h2 className="ops-card__title">Chưa thấy câu trả lời?</h2>
          <div className="info-text">
            <p>Đăng nhập rồi hỏi trợ lý ở trang Tìm trạm. SạcĐâu chưa có tổng đài hỗ trợ.</p>
          </div>
          <div className="ops-actions ops-actions--start info-cta">
            <Link to="/stations" className="btn btn--primary">
              Hỏi trợ lý
            </Link>
          </div>
        </section>
      </main>
    </>
  );
}
