export function SleepMoon() {
  return (
    <span className="dv-sleep-moon keep-motion" aria-hidden="true">
      <svg viewBox="0 0 96 96" fill="none">
        <defs>
          <linearGradient id="dv-sleep-moon-grad" x1="18" y1="18" x2="78" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--color-accent-2)" />
            <stop offset="40%" stopColor="var(--color-accent)" />
            <stop offset="100%" stopColor="var(--color-green-2)" />
          </linearGradient>
        </defs>
        <path
          d="M41.16 12.66A36 36 0 1 0 83.34 54.84 30 30 0 0 1 41.16 12.66Z"
          fill="url(#dv-sleep-moon-grad)"
        />
        <path
          d="M65 18l1.6 4.8 4.8 1.6-4.8 1.6L65 30.8l-1.6-4.8-4.8-1.6 4.8-1.6L65 18Z"
          fill="var(--color-accent)"
          opacity="0.85"
        />
        <circle cx="76" cy="36" r="2.6" fill="var(--color-accent-2)" opacity="0.9" />
      </svg>
    </span>
  );
}

export function SleepFigureArt() {
  return (
    <span className="dv-sleep-fig" aria-hidden="true">
      <svg className="dv-sleep-cap keep-motion" viewBox="0 0 64 48" fill="none">
        <path
          d="M11 35C14 19 26 8 45 7c4.5 0 7.6 2.2 8.2 4.8-7.5 1.8-12 6.8-13.2 13.8-1 5.6 1 9.4 2.4 11.4H11Z"
          fill="var(--color-forest)"
        />
        <rect
          x="8"
          y="33"
          width="36"
          height="9"
          rx="4.5"
          fill="var(--color-green-2)"
        />
        <circle cx="53.5" cy="12.5" r="4.5" fill="var(--color-accent)" />
      </svg>

      <span className="dv-sleep-zzz">
        <svg className="dv-zzz dv-zzz--1 keep-motion" style={{ '--i': 0 }} viewBox="0 0 20 20" width="14" height="14" fill="none">
          <path d="M4 5h12L4 15h12" stroke="var(--color-forest)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg className="dv-zzz dv-zzz--2 keep-motion" style={{ '--i': 1 }} viewBox="0 0 20 20" width="18" height="18" fill="none">
          <path d="M4 5h12L4 15h12" stroke="var(--color-green-2)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg className="dv-zzz dv-zzz--3 keep-motion" style={{ '--i': 2 }} viewBox="0 0 20 20" width="12" height="12" fill="none">
          <path d="M4 5h12L4 15h12" stroke="var(--color-forest)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </span>
  );
}
