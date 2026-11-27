// Each mat is drawn once and reused through <use>.
export default function Defs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <symbol id="mat-on" viewBox="0 0 60 84">
          <rect x="2" y="2" width="56" height="80" rx="3" fill="#a80000" stroke="#b6862c" strokeWidth="1.6" />
          <rect x="6" y="6" width="48" height="72" rx="1.5" fill="none" stroke="#b6862c" strokeWidth=".7" opacity=".8" />
          <path d="M17 64 V40 C17 30 24 24 30 16 C36 24 43 30 43 40 V64 Z" fill="#7d0000" stroke="#b6862c" strokeWidth="1.2" />
          <path d="M24 64 V45 C24 40 27 37 30 33 C33 37 36 40 36 45 V64 Z" fill="none" stroke="#b6862c" strokeWidth=".8" />
          <circle cx="30" cy="50" r="1.6" fill="#b6862c" />
          <path d="M4 1 H56 M4 83 H56" stroke="#b6862c" strokeWidth="1.4" strokeDasharray="1.2 1.6" />
        </symbol>
        <symbol id="mat-sel" viewBox="0 0 60 84">
          <rect x="2" y="2" width="56" height="80" rx="3" fill="#b6862c" stroke="#171717" strokeWidth="1.6" />
          <rect x="6" y="6" width="48" height="72" rx="1.5" fill="none" stroke="#171717" strokeWidth=".7" opacity=".7" />
          <path d="M17 64 V40 C17 30 24 24 30 16 C36 24 43 30 43 40 V64 Z" fill="#e7c97f" stroke="#171717" strokeWidth="1.2" />
          <path d="M4 1 H56 M4 83 H56" stroke="#171717" strokeWidth="1.4" strokeDasharray="1.2 1.6" />
        </symbol>
        <symbol id="mat-off" viewBox="0 0 60 84">
          <rect x="2" y="2" width="56" height="80" rx="3" fill="#ece8e1" stroke="#d3cdc4" strokeWidth="1.4" />
          <rect x="6" y="6" width="48" height="72" rx="1.5" fill="none" stroke="#ddd7cd" strokeWidth=".7" />
          <path d="M17 64 V40 C17 30 24 24 30 16 C36 24 43 30 43 40 V64 Z" fill="#f3f0ea" stroke="#d3cdc4" strokeWidth="1.1" />
          <path d="M24 64 V45 C24 40 27 37 30 33 C33 37 36 40 36 45 V64 Z" fill="none" stroke="#ddd7cd" strokeWidth=".8" />
          <circle cx="30" cy="50" r="1.6" fill="#d3cdc4" />
          <path d="M4 1 H56 M4 83 H56" stroke="#ddd7cd" strokeWidth="1.4" strokeDasharray="1.2 1.6" />
        </symbol>
        <symbol id="mat-pending" viewBox="0 0 60 84">
          <rect x="2" y="2" width="56" height="80" rx="3" fill="#f6ecd2" stroke="#b6862c" strokeWidth="1.4" strokeDasharray="3 2.4" />
          <rect x="6" y="6" width="48" height="72" rx="1.5" fill="none" stroke="#e7c97f" strokeWidth=".7" />
          <path d="M17 64 V40 C17 30 24 24 30 16 C36 24 43 30 43 40 V64 Z" fill="#fbf5e4" stroke="#d9b867" strokeWidth="1.1" />
          <circle cx="30" cy="50" r="1.6" fill="#d9b867" />
        </symbol>
      </defs>
    </svg>
  );
}
