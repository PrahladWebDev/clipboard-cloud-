'use client';

import { fileSize } from '@/lib/format';
import type { useTransfers } from '@/hooks/useTransfers';

export default function Transfers({ api }: { api: ReturnType<typeof useTransfers> }) {
  if (!api.transfers.length) return null;
  return (
    <ul className="transfers" aria-label="Direct transfers">
      {api.transfers.map((t) => {
        const incoming = t.direction === 'in';
        const text = {
          offered: incoming ? `${t.label} wants to send you this directly.` : 'Waiting for another device to accept. Keep this tab open.',
          connecting: `Connecting to ${t.label}`,
          moving: `${incoming ? `From ${t.label}` : `To ${t.label}`}, ${fileSize(t.done)} of ${fileSize(t.size)}. Keep this tab open.`,
          done: incoming ? 'Received' : `${t.label} has it`,
          failed: t.message || 'It did not go through.',
        }[t.state];
        return (
          <li key={t.id + t.peer} className={t.state}>
            <div>
              <b>{t.name}</b> <span className="soft">{fileSize(t.size)}</span>
              <p>{text}</p>
              {t.state === 'moving' && <progress max={t.size} value={t.done} aria-label={`${t.name} progress`} />}
            </div>
            <div className="actions">
              {incoming && t.state === 'offered' && <button className="btn small" onClick={() => api.accept(t)}>Receive</button>}
              <button className="btn small quiet" onClick={() => api.dismiss(t)}>{t.state === 'done' || t.state === 'failed' ? 'Close' : incoming && t.state === 'offered' ? 'No thanks' : 'Cancel'}</button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
