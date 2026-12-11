// Icon phẳng của trợ lý: viên pin có mặt cười, vẽ bằng SVG để nét ở cỡ 20–24px.
// Bản 3D đầy đủ (5 tư thế) nằm ở public/images/mascot/.
export default function BatteryBuddy({ size = 22, className = '' }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="9" y="1.5" width="6" height="3" rx="1.2" fill="#12A150" />
      <rect x="4.5" y="3.6" width="15" height="19" rx="4" fill="#12A150" />
      <ellipse cx="9.6" cy="9.2" rx="1.25" ry="1.55" fill="#fff" />
      <ellipse cx="14.4" cy="9.2" rx="1.25" ry="1.55" fill="#fff" />
      <path d="M9.9 12.1q2.1 1.7 4.2 0" fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="7" y="15.1" width="10" height="2.4" rx="1.1" fill="#C4F03C" />
      <rect x="7" y="18.5" width="10" height="2.4" rx="1.1" fill="#C4F03C" />
    </svg>
  );
}
