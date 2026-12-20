import type { ReactNode } from 'react';

/** Width of a flexible column when the screen is too narrow for the whole table. */
const FLEX_MIN = 320;
const minWidth = (widths: (number | undefined)[], flexMin: number) => widths.reduce<number>((n, w) => n + (w ?? flexMin), 0);

/** A table with fixed column widths; columns without a width share the rest. Scrolls sideways on small screens. */
export function FixedTable({ widths, flexMin = FLEX_MIN, children }: { widths: (number | undefined)[]; flexMin?: number; children: ReactNode }) {
  return (
    <div className="table">
      <table className="fixed" style={{ minWidth: minWidth(widths, flexMin) }}>
        <colgroup>{widths.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>
        {children}
      </table>
    </div>
  );
}
