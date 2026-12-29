import { useEffect, useRef, useState } from 'react';
import helloArm from './rig/hello-arm.webp';
import helloBody from './rig/hello-body.webp';
import helloMouth from './rig/hello-mouth.webp';
import helloBlink from './rig/hello-blink.webp';
import helloGlow from './rig/hello-glow.webp';
import thinkingGlow from './rig/thinking-glow.webp';
import foundBody from './rig/found-body.webp';
import foundEyes from './rig/found-eyes.webp';
import oopsArmLeft from './rig/oops-arm-left.webp';
import oopsArmRight from './rig/oops-arm-right.webp';
import oopsBody from './rig/oops-body.webp';
import heroArm from './rig/hero-arm.webp';
import heroBody from './rig/hero-body.webp';
import './mascot.css';

// Thứ tự từ sau ra trước. Ảnh trong rig/ do scripts/mascot/cut_layers.py tách,
// tư thế nào không phải cắt thân thì dùng luôn ảnh gốc
const RIGS = {
  hello: { arm: helloArm, body: helloBody, mouth: helloMouth, blink: helloBlink, glow: helloGlow },
  thinking: { body: '/images/mascot/thinking.webp', glow: thinkingGlow },
  found: { body: foundBody, eyes: foundEyes },
  oops: { 'arm-left': oopsArmLeft, 'arm-right': oopsArmRight, body: oopsBody },
  sleepy: { body: '/images/mascot/sleepy.webp' },
  hero: { body: heroBody, arm: heroArm }, // chỉ cho trang chủ, khung 420x498, rộng theo thẻ cha
};

// oops hay hiện đúng lúc mất mạng nên tải sẵn khi trang rảnh. Phải giữ tham chiếu,
// không thì trình duyệt dọn ảnh và lúc cần lại đi tải
const kept = [];
export function preloadPoses(poses) {
  for (const src of poses.flatMap((pose) => Object.values(RIGS[pose]))) {
    const img = new Image();
    img.src = src;
    kept.push(img);
  }
}
window.addEventListener(
  'load',
  () => {
    const whenIdle = window.requestIdleCallback ?? ((run) => setTimeout(run, 1000)); // Safari không có
    whenIdle(() => preloadPoses(['oops']));
  },
  { once: true },
);

// Hình trang trí nên luôn aria-hidden, trang dùng nó phải có chữ giải thích riêng.
// busy: vạch pin sáng theo nhịp (thinking, hello)
// still: đứng yên từ đầu, dùng khi báo sự cố
// flush: ảnh có lề trong suốt, kéo sang trái cho thẳng mép chữ bên dưới
export default function Mascot({ pose = 'hello', size = 160, busy = false, still = false, flush = false, className = '' }) {
  const rigRef = useRef(null);
  const [readyPose, setReadyPose] = useState(null);

  // Đủ mọi lớp mới hiện. Hỏng một lớp thì ẩn cả hình, khung vẫn giữ chỗ để trang không nhảy
  useEffect(() => {
    let cancelled = false;
    Promise.all([...rigRef.current.children].map((img) => img.decode()))
      .then(() => !cancelled && setReadyPose(pose))
      .catch(() => {});
    return () => {
      cancelled = true;
      setReadyPose(null);
    };
  }, [pose]);

  const ready = readyPose === pose;
  const state = [ready && 'is-ready', ready && !still && 'is-live', busy && 'is-busy', flush && 'is-flush'].filter(Boolean);

  return (
    <div
      className={['mascot', `mascot--${pose}`, 'keep-motion', ...state, className].join(' ').trim()}
      style={{ '--size': `${size}px` }}
      aria-hidden="true"
    >
      <div className="mascot__rig" ref={rigRef} key={pose}>
        {Object.entries(RIGS[pose]).map(([layer, src]) => (
          <img key={layer} className={`mascot__layer mascot__layer--${layer} keep-motion`} src={src} width="320" height="320" alt="" />
        ))}
      </div>
      {pose === 'sleepy' && (
        <svg className="mascot__zzz" viewBox="0 0 320 320" fill="none">
          {/* Cùng nét chữ Z với SleepArt */}
          {['translate(230 40) scale(1.1)', 'translate(250 14) scale(1.5)', 'translate(276 -18) scale(2)'].map((place) => (
            <g key={place} transform={place}>
              <path d="M4 5h12L4 15h12" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
