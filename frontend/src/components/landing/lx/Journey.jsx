import { useEffect, useState } from 'react';
import useInView from './useInView';
import CountUp from './CountUp';
import { FARE, fmtVnd } from './data';

// Đường số cổng trống trong ngày (minh hoạ) cho thẻ "Tìm trạm".
const WAVE = [14, 18, 11, 22, 19, 25, 16, 21, 12, 17, 23, 19, 26, 20, 15, 22, 18, 24, 19];
const wavePath = WAVE.map((v, i) => `${i ? 'L' : 'M'}${(i / (WAVE.length - 1)) * 300},${60 - v * 2}`).join(' ');
const CHARGE = 'M0,70 C40,66 70,52 110,42 S180,22 220,18 S280,12 300,10';

function Countdown({ run }) {
  const [left, setLeft] = useState(FARE.holdMin * 60);
  useEffect(() => {
    if (!run) return undefined;
    const t = setInterval(() => setLeft((s) => (s <= 1 ? FARE.holdMin * 60 : s - 1)), 1000);
    return () => clearInterval(t);
  }, [run]);
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  return <span className="lx-num lx-bento__big">{mm}:{ss}</span>;
}

function Step({ n, label }) {
  return (
    <p className="lx-step">
      <span className="lx-step__no" aria-hidden="true">{n}</span>
      <span className="lx-step__label">Bước {n} · {label}</span>
    </p>
  );
}

export default function Journey() {
  const [ref, inView] = useInView();
  return (
    <section id="hanh-trinh" ref={ref} className={`lx-sec lx-journey${inView ? ' is-in' : ''}`} aria-labelledby="journey-title">
      <div className="lx-wrap">
        <div className="lx-head lx-head--center lx-reveal">
          <h2 id="journey-title">
            Mọi thứ một lần sạc cần,
            <span>gói gọn trong <em>4</em> bước.</span>
          </h2>
          <p>Từ lúc tìm trạm tới lúc trả tiền, bạn chỉ cần một tài khoản SạcĐâu.</p>
        </div>

        <div className="lx-bento-wrap">
        <img className="lx-mascot lx-mascot--steps" src="/images/mascot/landing/steps.webp" width="300" height="495" alt="" loading="lazy" decoding="async" />
        <div className="lx-bento">
          <article className="lx-card lx-card--a lx-reveal" style={{ '--k': 0 }}>
            <Step n={1} label="Tìm trạm" />
            <h3>Cổng trống, cập nhật liên tục</h3>
            <p className="lx-card__text">Bản đồ đọc trạng thái từng cổng do thiết bị ở trạm gửi lên, không cần gọi điện hỏi.</p>
            <div className="lx-card__row">
              <CountUp className="lx-bento__big" to={19} run={inView} />
              <span className="lx-card__unit">cổng đang trống<br />quanh bạn</span>
            </div>
            <svg className="lx-wave" viewBox="0 0 300 62" preserveAspectRatio="none" aria-hidden="true">
              <path d={wavePath} pathLength="1" />
            </svg>
          </article>

          <article className="lx-card lx-card--b lx-reveal" style={{ '--k': 1 }}>
            <img className="lx-deco lx-deco--cal" src="/images/3d/calendar.webp" width="760" height="547" alt="" loading="lazy" decoding="async" />
            <Step n={2} label="Giữ chỗ" />
            <h3>Giữ cổng trong lúc bạn đặt cọc</h3>
            <div className="lx-card__row">
              <Countdown run={inView} />
              <span className="lx-card__unit">thời gian giữ<br />chỗ còn lại</span>
            </div>
            <ul className="lx-ticks">
              <li><span>Tiền cọc</span><b>{fmtVnd(FARE.deposit)}</b></li>
              <li><span>Huỷ trước 2 giờ</span><b>Hoàn cọc</b></li>
            </ul>
          </article>

          <article className="lx-card lx-card--c lx-reveal" style={{ '--k': 2 }}>
            <svg className="lx-ring" viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="50" />
              <circle cx="60" cy="60" r="50" pathLength="1" className="lx-ring__val" />
            </svg>
            <span className="lx-ring__code lx-num">A7K2</span>
            <Step n={3} label="Check-in" />
            <h3>Đưa mã cho quản lý trạm</h3>
            <p className="lx-card__text">Tới sớm hoặc trễ tối đa 15 phút so với giờ đã đặt.</p>
          </article>

          <article className="lx-card lx-card--d lx-reveal" style={{ '--k': 3 }}>
            <span className="lx-pill">Đang sạc</span>
            <span className="lx-bento__big"><CountUp to={18.4} decimals={1} prefix="+" run={inView} /> kWh</span>
            <svg className="lx-charge" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true">
              <path d={CHARGE} pathLength="1" />
              <circle cx="220" cy="18" r="5" />
            </svg>
            <h3>Cắm sạc, theo dõi từng kWh</h3>
          </article>

          <article className="lx-card lx-card--e lx-reveal" style={{ '--k': 4 }}>
            <div className="lx-pay" aria-hidden="true">
              <span className="lx-pay__row"><span>Tiền điện 18,4 kWh</span><b>64.400đ</b></span>
              <span className="lx-pay__row"><span>Đã cọc</span><b>−20.000đ</b></span>
              <span className="lx-pay__row lx-pay__total"><span>Còn lại</span><b>44.400đ</b></span>
              <span className="lx-pay__ok">Đã thanh toán qua VNPay</span>
            </div>
            <Step n={4} label="Thanh toán" />
            <h3>Trả phần còn lại qua VNPay</h3>
            <p className="lx-card__text">Tiền điện tính theo kWh, trừ đi tiền cọc đã trả.</p>
          </article>
        </div>
        </div>
      </div>
    </section>
  );
}
