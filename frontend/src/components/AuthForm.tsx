'use client';

import { useState } from 'react';
import TopBar from './TopBar';
import { problem } from '@/lib/api';

/** Login, sign-up and password pages: a heading, one or two fields, a button. */
export default function AuthForm({ title, intro, button, email, password, onSubmit, children }: {
  title: string;
  intro: string;
  button: string;
  email?: boolean;
  password?: 'current-password' | 'new-password';
  onSubmit: (email: string, password: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [values, setValues] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <TopBar />
      <main className="narrow">
        <h1>{title}</h1>
        <p>{intro}</p>
        <form className="sheet auth" onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          setBusy(true);
          try { await onSubmit(values.email, values.password); } catch (err) { setError(problem(err)); }
          setBusy(false);
        }}>
          {email && <label>Email<input type="email" required autoComplete="email" value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} /></label>}
          {password && (
            <label>{password === 'new-password' ? 'New password' : 'Password'}
              <input type="password" required minLength={password === 'new-password' ? 8 : undefined} autoComplete={password} value={values.password} onChange={(e) => setValues({ ...values, password: e.target.value })} />
              {password === 'new-password' && <small>At least 8 characters.</small>}
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn" disabled={busy}>{busy ? 'One moment' : button}</button>
        </form>
        {children}
      </main>
    </>
  );
}
