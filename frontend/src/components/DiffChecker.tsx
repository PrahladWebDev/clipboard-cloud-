'use client';

import { useEffect, useRef, useState } from 'react';
import { diffLines, DiffLine, DiffResult } from '@/lib/diff';
import { decryptText, encryptText } from '@/lib/crypto';
import { MAX_TEXT } from '@/lib/api';
import type { SessionApi } from '@/hooks/useSession';

type Side = 'their' | 'your';
interface Row { left: DiffLine | null; right: DiffLine | null }

/** Pairs a removed line with the line that replaced it, for a side-by-side view. */
function toRows(lines: DiffLine[]): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    if (line.type === 'equal') rows.push({ left: line, right: line });
    else if (line.type === 'remove' && line.words && next?.type === 'add' && next.words) { rows.push({ left: line, right: next }); i++; }
    else if (line.type === 'remove') rows.push({ left: line, right: null });
    else rows.push({ left: null, right: line });
  }
  return rows;
}

/**
 * Two texts compared live across devices. In an encrypted session both sides
 * are encrypted before they leave the browser, and compared here.
 */
export default function DiffChecker({ api, notify }: { api: SessionApi; notify: (text: string) => void }) {
  const { diff, key, act } = api;
  const [texts, setTexts] = useState({ their: '', your: '' });
  const [result, setResult] = useState<DiffResult | null>(null);
  const latest = useRef(texts);
  const pending = useRef<Partial<Record<Side, ReturnType<typeof setTimeout>>>>({});
  latest.current = texts;

  useEffect(() => {
    if (!diff) return;
    let gone = false;
    (async () => {
      const open = (text: string) => (key && text ? decryptText(key, text) : text);
      try {
        const [their, your] = await Promise.all([open(diff.their), open(diff.your)]);
        if (gone) return;
        // Keep what is being typed here and has not been sent yet.
        const next = { their: pending.current.their ? latest.current.their : their, your: pending.current.your ? latest.current.your : your };
        setTexts(next);
        setResult(diff.compared ? diffLines(their, your) : null);
      } catch { /* sent with another key */ }
    })();
    return () => { gone = true; };
  }, [diff, key]);

  async function push(side: Side) {
    clearTimeout(pending.current[side]);
    const text = latest.current[side];
    await act('diff:update', { side, content: key && text ? await encryptText(key, text) : text });
    delete pending.current[side];
  }

  function type(side: Side, value: string) {
    if (value.length > MAX_TEXT) { notify('That text is too long to compare.'); return; }
    setTexts({ ...texts, [side]: value });
    setResult(null);
    clearTimeout(pending.current[side]);
    pending.current[side] = setTimeout(() => push(side), 300);
  }

  async function compare() {
    // Send the last keystrokes first, or the others would compare older text.
    for (const side of ['their', 'your'] as Side[]) if (pending.current[side]) await push(side);
    act('diff:compare');
  }

  if (!diff?.open) return null;
  const rows = result && !result.identical ? toRows(result.lines) : [];
  return (
    <section className="sheet diff" aria-label="Compare two texts">
      <div className="section-head">
        <h2>Compare two texts</h2>
        <button className="link" onClick={() => act('diff:close')}>Close for everyone</button>
      </div>
      <div className="diff-inputs">
        {(['their', 'your'] as Side[]).map((side) => {
          const by = side === 'their' ? diff.theirBy : diff.yourBy;
          return (
            <label key={side}>
              <span>{side === 'their' ? 'First text' : 'Second text'}{by && <small> from {by}</small>}</span>
              <textarea value={texts[side]} rows={7} spellCheck={false} onChange={(e) => type(side, e.target.value)} placeholder="Paste on any device" />
            </label>
          );
        })}
      </div>
      <div className="actions">
        <button className="btn small" onClick={compare} disabled={!texts.their && !texts.your}>Compare</button>
        <button className="btn small quiet" onClick={() => act('diff:clear')}>Clear both</button>
      </div>
      {result && (
        <div role="status">
          <p>{result.identical ? 'The two texts are the same.' : `${result.stats.additions} added, ${result.stats.removals} removed, ${result.stats.unchanged} unchanged.`}</p>
          {rows.length > 0 && (
            <div className="diff-view" tabIndex={0} role="region" aria-label="Differences">
              <table>
                <tbody>
                  {rows.map((row, i) => <tr key={i}><Cell line={row.left} side="remove" /><Cell line={row.right} side="add" /></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Cell({ line, side }: { line: DiffLine | null; side: 'remove' | 'add' }) {
  if (!line) return <><td className="no" /><td className="blank" /></>;
  const changed = line.type === side;
  return (
    <>
      <td className="no">{side === 'remove' ? line.leftNo : line.rightNo}</td>
      <td className={changed ? side : ''}>
        {changed && <span className="sign">{side === 'add' ? '+ ' : '− '}</span>}
        {line.words && changed
          ? line.words.filter((w) => !w.changed || w.side === side).map((w, i) => (w.changed ? <mark key={i}>{w.text}</mark> : <span key={i}>{w.text}</span>))
          : line.text || ' '}
      </td>
    </>
  );
}
