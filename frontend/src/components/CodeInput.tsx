'use client';

import { useState } from 'react';
import type { Result } from '@/lib/types';

export default function CodeInput({ onJoin, label = 'Join' }: { onJoin: (code: string) => Promise<Result>; label?: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function join(value: string) {
    if (value.length !== 6) { setError('Type all 6 digits.'); return; }
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await onJoin(value);
    if (!result.ok) { setError(result.message || 'That did not work. Try again.'); setBusy(false); }
  }

  return (
    <form className="code-form" onSubmit={(e) => { e.preventDefault(); join(code); }}>
      <div className="code-row">
        <input
          value={code}
          onChange={(e) => {
            const value = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(value);
            setError('');
            if (value.length === 6 && value !== code) join(value);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          aria-label="6-digit code"
          aria-invalid={Boolean(error)}
          className="code-input"
        />
        <button className="btn" disabled={busy}>{busy ? 'Joining' : label}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
