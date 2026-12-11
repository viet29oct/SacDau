// Số "lăn" từng chữ số như thẻ giá ETH tham chiếu. Chỉ dùng transform, không render lại theo frame.
const DIGITS = '0123456789';

export default function RollingNumber({ text, className = '' }) {
  return (
    <span className={`lx-roll ${className}`} aria-label={text}>
      {[...text].map((ch, i) =>
        DIGITS.includes(ch) ? (
          <span key={`${text.length - i}`} className="lx-roll__col" aria-hidden="true">
            <span className="lx-roll__strip" style={{ transform: `translateY(-${Number(ch) * 10}%)` }}>
              {[...DIGITS].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={`${text.length - i}`} aria-hidden="true">
            {ch}
          </span>
        )
      )}
    </span>
  );
}
