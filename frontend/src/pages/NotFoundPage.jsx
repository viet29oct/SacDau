import { Link } from 'react-router-dom';
import Mascot from '../components/mascot/Mascot';
import SiteBar from '../components/SiteBar';
import '../styles/ops.css';

export default function NotFoundPage() {
  return (
    <>
      <SiteBar />
      <main id="main" className="ops-notice">
        <div className="container">
          <div className="ops-notice__card">
            {/* Ảnh có lề trong suốt, kéo sang trái cho thẳng mép chữ */}
            <Mascot pose="thinking" className="-ml-9" />
            <p className="ops-notice__badge" aria-hidden="true">
              404
            </p>
            <h1 className="ops-notice__title">Không tìm thấy trang này.</h1>
            <p className="ops-notice__lead">Đường dẫn có thể đã đổi hoặc không còn tồn tại.</p>
            <div className="ops-actions ops-actions--start">
              <Link to="/" className="btn btn--primary">
                Về trang chủ
              </Link>
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
