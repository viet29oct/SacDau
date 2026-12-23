// Nút mũi tên mở/đóng phần chi tiết của một dòng bảng. Cả dòng cũng bấm được nên phải chặn sự kiện nổi lên
export default function FoldButton({ open, controls, label, onClick }) {
  return (
    <button
      type="button"
      className="ops-fold"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <span aria-hidden="true">▾</span>
    </button>
  );
}
