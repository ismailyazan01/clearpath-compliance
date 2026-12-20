// One attached creative file: its fingerprint, what the reader got from it and what it couldn't read,
// and, when its text is the ad text, what the requester changed. Used while submitting and reviewing.
import { useState } from 'react';
import type { Asset } from '../../../src/review/model.js';
import { readableKind } from '../../../src/review/creative.js';
import { diffWords, type Seg } from '../lib/diff';
import { plural } from '../lib/format';
import { Lozenge, Note } from './ui';

/** Runs of changed words: a deletion next to an insertion is one change. */
export function changeCount(segs: Seg[]): number {
  let n = 0;
  segs.forEach((x, i) => { if (x.t !== 'same' && (i === 0 || segs[i - 1].t === 'same')) n++; });
  return n;
}

export function DiffText({ segs }: { segs: Seg[] }) {
  return <div className="copy">{segs.map((x, i) => x.t === 'same' ? x.s : x.t === 'add' ? <ins key={i}>{x.s}</ins> : <del key={i}>{x.s}</del>)}</div>;
}

const KIND = { pdf: 'PDF', html: 'Web page' } as const;

export function CreativeFile({ asset: a, copy, isSource, onUse, onRemove, side }: {
  asset: Asset; copy: string; isSource: boolean; onUse?: () => void; onRemove?: () => void;
  /** Whose view this is: the requester attaching it, or the reviewer reading the version. */
  side: 'requester' | 'reviewer';
}) {
  const [showText, setShowText] = useState(false);
  const e = a.extraction;
  const kind = readableKind(a.name);
  const person = e?.notes.filter((n) => n.person) ?? [];
  const info = e?.notes.filter((n) => !n.person) ?? [];
  const segs = e && isSource ? diffWords(e.text, copy) : [];
  const changes = changeCount(segs);
  return (
    <div className={`creative-file${isSource ? ' source' : ''}`} data-file={a.name}>
      <div className="creative-head">
        <Lozenge tone={e ? 'inprogress' : 'default'}>{kind ? KIND[kind] : 'File'}</Lozenge>
        <b className="grow">{a.name}</b>
        <span className="faint small">{(a.bytes / 1024).toFixed(0)} KB, SHA-256 <span className="mono">{a.sha256.slice(0, 12)}</span></span>
        {onRemove && <button className="link" onClick={onRemove}>Remove</button>}
      </div>
      {a.readError && <Note tone="warn">{a.readError} The file is still fingerprinted; type its text.</Note>}
      {!e && !a.readError && <p className="small faint">Fingerprinted only: this kind of file isn't read. The reviewer compares it with the ad text.</p>}
      {e && (
        <>
          <p className="small muted">
            Read with {e.reader}: {e.pages ? `${plural(e.pages, 'page')}, ` : ''}{plural(e.text ? e.text.split('\n').filter(Boolean).length : 0, 'line')} of text.
          </p>
          {person.map((n) => <Note key={n.kind} tone="warn">{n.message}{n.quotes && <ul className="quote-list">{n.quotes.map((q, i) => <li key={i}>“{q}”</li>)}</ul>}</Note>)}
          {info.length > 0 && (
            <ul className="creative-notes small muted">
              {info.map((n) => <li key={n.kind}>{n.message}{n.quotes && <> {n.quotes.map((q, i) => <span key={i} className="quote-inline">“{q}”</span>)}</>}</li>)}
            </ul>
          )}
          {isSource ? (
            <div className="stack" style={{ gap: 6 }}>
              <p className="small">
                <b>The ad text was read from this file.</b>{' '}
                {changes === 0 ? 'It is exactly the text as read.' : `${side === 'requester' ? 'You have' : 'The requester'} changed it in ${plural(changes, 'place')} since it was read${side === 'requester' ? ': the reviewer sees each change' : ''}.`}
              </p>
              {changes > 0 && <details open={side === 'reviewer'}><summary>Changes from the text as read</summary><DiffText segs={segs} /></details>}
            </div>
          ) : onUse ? (
            <div className="acts row"><button onClick={onUse}>Use as the ad text</button>{e.text && copy.trim() && <span className="small faint">The ad text doesn't come from this file. If the file is the ad, use its text so the checks read what consumers see.</span>}</div>
          ) : <p className="small faint">Not used as the ad text.</p>}
          <button className="link small" aria-expanded={showText} onClick={() => setShowText(!showText)}>{showText ? 'Hide the text as read' : 'Show the text as read'}</button>
          {showText && (e.lines?.length ? <LineTable lines={e.lines} /> : <div className="copy">{e.text || <span className="faint">No text</span>}</div>)}
        </>
      )}
    </div>
  );
}

function LineTable({ lines }: { lines: NonNullable<NonNullable<Asset['extraction']>['lines']> }) {
  const pages = [...new Set(lines.map((l) => l.page))];
  return (
    <table className="lines-table">
      <thead><tr><th>Page</th><th>Size</th><th>Text</th></tr></thead>
      <tbody>{pages.flatMap((p) => lines.filter((l) => l.page === p).map((l, i) => (
        <tr key={`${p}-${i}`}><td className="faint">{i === 0 ? p : ''}</td><td className="faint nowrap">{l.size} pt</td><td style={{ fontSize: Math.max(11, Math.min(18, l.size)) }}>{l.text}</td></tr>
      )))}</tbody>
    </table>
  );
}
