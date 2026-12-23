import { useEffect, useRef, useState } from 'react';
import helloArm from './rig/hello-arm.webp';
import helloBody from './rig/hello-body.webp';
import helloMouth from './rig/hello-mouth.webp';
import helloBlink from './rig/hello-blink.webp';
import './mascot.css';

// Thứ tự từ sau ra trước. Ảnh do scripts/mascot/cut_layers.py tách
const RIGS = {
  hello: { arm: helloArm, body: helloBody, mouth: helloMouth, blink: helloBlink },
};

// Hình trang trí nên luôn aria-hidden, trang dùng nó phải có chữ giải thích riêng
export default function Mascot({ pose = 'hello', size = 160 }) {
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
    };
  }, [pose]);

  return (
    <div
      className={`mascot mascot--${pose} keep-motion${readyPose === pose ? ' is-ready' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <div className="mascot__rig" ref={rigRef}>
        {Object.entries(RIGS[pose]).map(([layer, src]) => (
          <img key={layer} className={`mascot__layer mascot__layer--${layer}`} src={src} width="320" height="320" alt="" />
        ))}
      </div>
    </div>
  );
}
