// Small line icons drawn on a 16px grid, so they stay crisp and need no icon font or download.
import type { ReactNode } from 'react';

function Svg({ size = 16, children, label }: { size?: number; children: ReactNode; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {children}
    </svg>
  );
}

type P = { size?: number; label?: string };

export const Icon = {
  Logo: ({ size = 16 }: P) => <Svg size={size}><path d="M4 8.5l2.5 2.5L12 5.5" strokeWidth={2} /></Svg>,
  Board: (p: P) => <Svg {...p}><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11M10 2.5v11" /></Svg>,
  Pipeline: (p: P) => <Svg {...p}><circle cx="3.5" cy="8" r="1.75" /><circle cx="12.5" cy="4" r="1.75" /><circle cx="12.5" cy="12" r="1.75" /><path d="M5.25 8h2c1.5 0 1.5-4 3.5-4M7.25 8c1.5 0 1.5 4 3.5 4" /></Svg>,
  Inbox: (p: P) => <Svg {...p}><path d="M2 9.5l1.6-5.2A1 1 0 0 1 4.55 3.5h6.9a1 1 0 0 1 .95.8L14 9.5V12a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V9.5z" /><path d="M2 9.5h3.5l1 1.5h3l1-1.5H14" /></Svg>,
  List: (p: P) => <Svg {...p}><path d="M6 4h8M6 8h8M6 12h8" /><circle cx="2.75" cy="4" r=".5" fill="currentColor" /><circle cx="2.75" cy="8" r=".5" fill="currentColor" /><circle cx="2.75" cy="12" r=".5" fill="currentColor" /></Svg>,
  Pulse: (p: P) => <Svg {...p}><path d="M1.5 8.5h3l1.5-4 3 7.5 1.75-3.5h3.75" /></Svg>,
  Model: (p: P) => <Svg {...p}><path d="M1 12.5C3.6 12.5 4.6 11.4 5.6 8.6 6.6 5.7 7.1 3.5 8 3.5s1.4 2.2 2.4 5.1c1 2.8 2 3.9 4.6 3.9" /><circle cx="8" cy="12.5" r=".6" fill="currentColor" stroke="none" /><circle cx="5.4" cy="12.5" r=".6" fill="currentColor" stroke="none" /><circle cx="10.6" cy="12.5" r=".6" fill="currentColor" stroke="none" /></Svg>,
  Chart: (p: P) => <Svg {...p}><path d="M2.5 13.5h11" /><path d="M4.5 11V8M8 11V4M11.5 11V6.5" strokeWidth={2} /></Svg>,
  Book: (p: P) => <Svg {...p}><path d="M3 3.25A1.25 1.25 0 0 1 4.25 2H13v10H4.25A1.25 1.25 0 0 0 3 13.25V3.25z" /><path d="M3 13.25A1.25 1.25 0 0 0 4.25 14.5H13V12" /><path d="M6 5.5h4" /></Svg>,
  Shield: (p: P) => <Svg {...p}><path d="M8 1.75l5 2v4c0 3.25-2.25 5.5-5 6.5-2.75-1-5-3.25-5-6.5v-4l5-2z" /><path d="M5.75 8l1.5 1.5 3-3" /></Svg>,
  Copy: (p: P) => <Svg {...p}><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" /></Svg>,
  Plus: (p: P) => <Svg {...p}><path d="M8 3v10M3 8h10" strokeWidth={1.75} /></Svg>,
  Bell: (p: P) => <Svg {...p}><path d="M4 11V7a4 4 0 0 1 8 0v4l1.25 1.5H2.75L4 11z" /><path d="M6.5 14a1.75 1.75 0 0 0 3 0" /></Svg>,
  Search: (p: P) => <Svg {...p}><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></Svg>,
  ChevronLeft: (p: P) => <Svg {...p}><path d="M10 3.5L5.5 8l4.5 4.5" strokeWidth={1.75} /></Svg>,
  ChevronRight: (p: P) => <Svg {...p}><path d="M6 3.5L10.5 8 6 12.5" strokeWidth={1.75} /></Svg>,
  ChevronDown: (p: P) => <Svg {...p}><path d="M3.5 6l4.5 4.5L12.5 6" strokeWidth={1.75} /></Svg>,
  Menu: (p: P) => <Svg {...p}><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></Svg>,
  Info: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6.25" /><path d="M8 7.25v4" /><circle cx="8" cy="4.9" r=".6" fill="currentColor" stroke="none" /></Svg>,
  Warning: (p: P) => <Svg {...p}><path d="M8 2.25l6.25 11H1.75L8 2.25z" /><path d="M8 6.5v3" /><circle cx="8" cy="11.4" r=".6" fill="currentColor" stroke="none" /></Svg>,
  Error: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6.25" /><path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" /></Svg>,
  Check: (p: P) => <Svg {...p}><circle cx="8" cy="8" r="6.25" /><path d="M5.25 8.25l1.85 1.85 3.65-3.85" /></Svg>,
  Play: (p: P) => <Svg {...p}><path d="M5 3.25v9.5L12.5 8 5 3.25z" fill="currentColor" /></Svg>,
  Pause: (p: P) => <Svg {...p}><path d="M5.5 3.5v9M10.5 3.5v9" strokeWidth={2} /></Svg>,
  Arrow: (p: P) => <Svg {...p}><path d="M2.5 8h10M9 4.5L12.5 8 9 11.5" /></Svg>,
  Comment: (p: P) => <Svg {...p}><path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5V4z" /></Svg>,
  Close: (p: P) => <Svg {...p}><path d="M4 4l8 8M12 4l-8 8" strokeWidth={1.75} /></Svg>,
  Doc: ({ size = 10 }: P) => (
    <svg width={size} height={size} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden><path d="M2.5 3h5M2.5 5h5M2.5 7h3" /></svg>
  ),
};
