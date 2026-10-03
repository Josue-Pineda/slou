// Smoothie cup stamp, drawn after the studio's wallet card: dome lid, straw, tapered cup.
export default function Cup({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 64 72" className={filled ? "cup on" : "cup"} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M37.5 3.5 L33 21" strokeWidth="5.5" />
        <path d="M13 30 C13 14 51 14 51 30" />
        <path d="M32 17 V29" strokeWidth="2.4" />
        <rect x="9" y="29" width="46" height="6.5" rx="3.2" />
        <path d="M13.5 36 L19 61 H45 L50.5 36" />
        <path d="M15.5 44 H48.5" />
      </g>
      <ellipse cx="32" cy="64" rx="19" ry="4.2" className="cup-base" />
    </svg>
  );
}
