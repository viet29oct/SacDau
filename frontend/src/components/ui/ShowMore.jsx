import Button from './Button';
import '../../styles/filter.css';

// Chân danh sách dài: đang hiện bao nhiêu trên tổng số, bấm để hiện thêm. Hiện đủ rồi thì ẩn
export default function ShowMore({ shown, total, unit, onMore }) {
  if (shown >= total) return null;
  return (
    <div className="show-more">
      <p role="status">
        Đang hiện {shown.toLocaleString('vi-VN')}/{total.toLocaleString('vi-VN')} {unit}
      </p>
      <Button variant="secondary" className="btn--sm" onClick={onMore}>
        Xem thêm
      </Button>
    </div>
  );
}
