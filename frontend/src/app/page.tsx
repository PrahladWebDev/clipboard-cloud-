'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSession, joinByCode, problem, sendItem } from '@/lib/api';
import { exportKeyToBase64, generateKey, sealItem } from '@/lib/crypto';
import { openMyDevices } from '@/lib/auth';
import { forgetSession, listSessions, Membership, saveMembership } from '@/lib/sessions';
import { DURATIONS } from '@/lib/durations';
import { kindOf, timeAgo, timeLeft } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import TopBar from '@/components/TopBar';
import CodeInput from '@/components/CodeInput';
import { NearbyDevices } from '@/components/Nearby';
import { useToasts } from '@/components/Toasts';

const EXAMPLE = 'Type something here.\nIt copies through to every device.';

export default function HomePage() {
  const router = useRouter();
  const { user } = useAuth();
  const { notify, view } = useToasts();
  const [text, setText] = useState('');
  const [hours, setHours] = useState(24);
  const [encrypted, setEncrypted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<Membership[]>([]);

  useEffect(() => setRecent(listSessions()), [user]);

  async function start() {
    setBusy(true);
    try {
      const key = encrypted ? await generateKey() : null;
      const mine = saveMembership({ ...(await createSession(encrypted, hours)), key: key && (await exportKeyToBase64(key)) });
      const typed = text.trim();
      if (typed) {
        const draft = { type: kindOf(typed), content: typed };
        await sendItem(mine, key ? await sealItem(key, draft) : draft);
      }
      router.push(`/clipboard/${mine.sessionId}`);
    } catch (err) {
      notify(problem(err, 'The session could not be started. Try again.'));
      setBusy(false);
    }
  }

  async function join(code: string) {
    try {
      router.push(`/clipboard/${saveMembership(await joinByCode(code)).sessionId}`);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: problem(err) };
    }
  }

  async function myDevices() {
    try {
      const known = listSessions().find((s) => s.personal);
      router.push(`/clipboard/${(known || saveMembership(await openMyDevices())).sessionId}`);
    } catch (err) {
      notify(problem(err));
    }
  }

  const shown = text || EXAMPLE;
  const sessions = recent.filter((s) => !s.personal);

  return (
    <>
      <TopBar />
      <main className="home">
        <section className="hero">
          <div className="hero-words">
            <h1>Copy here. Paste&nbsp;there.</h1>
            <p className="lead">Move text, links and files between your phone and computer. No login, nothing to install.</p>

            <div className="start">
              <button className="btn big" onClick={start} disabled={busy}>
                {busy ? 'Starting' : text.trim() ? 'Send this to my devices' : 'Start a session'}
              </button>
              <fieldset className="choice">
                <legend>Everything is deleted after</legend>
                {DURATIONS.map((d) => (
                  <label key={d.hours}>
                    <input type="radio" name="hours" checked={hours === d.hours} onChange={() => setHours(d.hours)} />
                    <span>{d.label}</span>
                  </label>
                ))}
              </fieldset>
              <label className="check">
                <input type="checkbox" checked={encrypted} onChange={(e) => setEncrypted(e.target.checked)} />
                <span>End-to-end encrypt it<small>Only your devices get the key. The server can&rsquo;t read a thing.</small></span>
              </label>
            </div>

            <div className="join">
              <h2>Have a code from another device?</h2>
              <CodeInput onJoin={join} />
            </div>
          </div>

          <div className="copies">
            <div className="sheet copy-1">
              <label htmlFor="try">Your laptop</label>
              <textarea id="try" value={text} onChange={(e) => setText(e.target.value.slice(0, 5000))} placeholder={EXAMPLE} spellCheck={false} />
            </div>
            <div className="sheet copy-2" data-paper="canary" aria-hidden="true"><span>Your phone</span><p>{shown}</p></div>
            <div className="sheet copy-3" data-paper="pink" aria-hidden="true"><span>Your tablet</span><p>{shown}</p></div>
          </div>
        </section>

        <section className="lists">
          <div>
            <h2>Your sessions</h2>
            {user ? (
              <div className="mine">
                <span><b>My devices</b><small>Always on, for every device you log in on. No code needed.</small></span>
                <button className="btn small" onClick={myDevices}>Open</button>
              </div>
            ) : (
              <p className="soft"><Link href="/login">Log in</Link> to get a clipboard that connects all your devices by itself.</p>
            )}
            {sessions.length > 0 && (
              <ul className="rows">
                {sessions.map((s) => (
                  <li key={s.sessionId}>
                    <span><b>{s.code ? `Session ${s.code}` : 'Session'}</b><small>Opened {timeAgo(s.openedAt || 0)}, ends in {timeLeft(s.expiresAt)}</small></span>
                    <span className="actions">
                      <button className="btn small quiet" onClick={() => { forgetSession(s.sessionId); setRecent(listSessions()); }}>Forget</button>
                      <Link className="btn small" href={`/clipboard/${s.sessionId}`}>Open</Link>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h2>Devices nearby</h2>
            <NearbyDevices notify={notify} />
          </div>
        </section>

        <section className="facts">
          <h2>What you can do with it</h2>
          <dl>
            <div><dt>Share from your phone</dt><dd>Install the site on Android and it appears in the Share menu of every app.</dd></div>
            <div><dt>Send a password once</dt><dd>One-time items open on one device, then they are gone for everyone.</dd></div>
            <div><dt>Move very large files</dt><dd>Over 50 MB, files go straight from one device to the other and never touch the server.</dd></div>
            <div><dt>Right-click to send</dt><dd>The <Link href="/extension">browser extension</Link> sends a selection, link or page from anywhere.</dd></div>
            <div><dt>Compare two texts</dt><dd>Paste one side on each device and see the differences together.</dd></div>
            <div><dt>Keep what matters</dt><dd>Save items to your account, in folders and with tags, for as long as you like.</dd></div>
          </dl>
        </section>
      </main>
      {view}
    </>
  );
}
