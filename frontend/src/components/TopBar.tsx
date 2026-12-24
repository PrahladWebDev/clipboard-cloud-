'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

type Theme = 'dark' | 'light';
const readTheme = (): Theme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

/** The current theme, kept in step with <html data-theme>. */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>('light');
  useEffect(() => {
    setTheme(readTheme());
    const watch = new MutationObserver(() => setTheme(readTheme()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);
  return theme;
}

export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="Clipboard Cloud, home">
      <svg viewBox="0 0 34 34" width="30" height="30" aria-hidden="true">
        <rect x="11" y="11" width="20" height="21" rx="2.5" className="logo-c" />
        <rect x="7" y="7" width="20" height="21" rx="2.5" className="logo-b" />
        <rect x="3" y="3" width="20" height="21" rx="2.5" className="logo-a" />
        <path d="M8 10h10M8 14.5h7" className="logo-ink" />
      </svg>
      <span>Clipboard Cloud</span>
    </Link>
  );
}

export default function TopBar({ children }: { children?: React.ReactNode }) {
  const theme = useTheme();
  const { user, loading, logout } = useAuth();

  function toggle() {
    const next: Theme = theme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch { /* for this visit only */ }
  }

  return (
    <header className={`topbar${children ? ' in-session' : ''}`}>
      <Logo />
      <nav>
        {children ?? (loading ? null : user ? (
          <>
            <Link href="/snippets">Saved</Link>
            <button type="button" onClick={logout} title={user.email}>Log out</button>
          </>
        ) : (
          <>
            <Link href="/login">Log in</Link>
            <Link href="/register">Sign up</Link>
          </>
        ))}
        <button type="button" className="icon" onClick={toggle} aria-label={theme === 'light' ? 'Use dark colours' : 'Use light colours'}>
          {theme === 'light' ? <Moon size={19} /> : <Sun size={19} />}
        </button>
      </nav>
    </header>
  );
}
