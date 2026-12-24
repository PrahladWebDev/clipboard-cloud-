'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSession, joinByCode, MAX_FILE_MB, problem, sendItem, uploadFile } from '@/lib/api';
import { encryptBlob, importKeyFromBase64, sealItem } from '@/lib/crypto';
import { openMyDevices } from '@/lib/auth';
import { listSessions, Membership, saveMembership } from '@/lib/sessions';
import { fileSize, kindOf, timeLeft } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import TopBar from '@/components/TopBar';
import CodeInput from '@/components/CodeInput';
import type { Draft } from '@/lib/types';

// The service worker puts what another app shared in this cache; see sw.js.
const CACHE = 'shared-in';

interface Shared { text: string; files: File[] }

async function takeShared(): Promise<Shared> {
  if (!('caches' in window)) return { text: '', files: [] };
  const cache = await caches.open(CACHE);
  const info = await cache.match('/shared/info');
  if (!info) return { text: '', files: [] };
  const { text, files } = await info.json();
  return {
    text,
    files: await Promise.all(files.map(async (f: { name: string; type: string }, i: number) => new File([await (await cache.match(`/shared/${i}`))!.blob()], f.name, { type: f.type }))),
  };
}

export default function SharePage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [shared, setShared] = useState<Shared | null>(null);
  const [sessions, setSessions] = useState<Membership[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    takeShared().then(setShared, () => setShared({ text: '', files: [] }));
    setSessions(listSessions().filter((s) => !s.encrypted || s.key));
  }, []);

  async function deliver(to: Membership) {
    const key = to.encrypted ? await importKeyFromBase64(to.key!) : null;
    const push = async (d: Draft) => sendItem(to, key ? await sealItem(key, d) : d);
    if (shared!.text) await push({ type: kindOf(shared!.text), content: shared!.text });
    for (const [i, file] of shared!.files.entries()) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`${file.name} is over ${MAX_FILE_MB} MB. Open the session and add it there to send it directly.`);
      setBusy(shared!.files.length > 1 ? `Sending ${i + 1} of ${shared!.files.length}` : 'Sending');
      const { fileUrl } = await uploadFile(to, key ? await encryptBlob(key, file) : file, key ? 'encrypted.bin' : file.name);
      await push({ type: file.type.startsWith('image/') && file.type !== 'image/svg+xml' ? 'image' : 'file', content: '', fileName: file.name, fileUrl, mimeType: file.type });
    }
    await caches.delete(CACHE);
    router.replace(`/clipboard/${to.sessionId}`);
  }

  async function send(where: () => Promise<Membership>) {
    setBusy('Sending');
    setError('');
    try { await deliver(await where()); } catch (err: any) { setError(err?.isAxiosError ? problem(err) : err.message); setBusy(''); }
  }

  if (!shared || loading) return <TopBar />;
  const empty = !shared.text && !shared.files.length;
  return (
    <>
      <TopBar />
      <main className="narrow">
        <h1>{empty ? 'Nothing to share' : 'Send to'}</h1>
        {empty ? <p>In another app, choose Share and then Clipboard Cloud. On Android this appears once you install the site from your browser&rsquo;s menu.</p> : (
          <>
            <div className="sheet preview">
              {shared.text && <p>{shared.text}</p>}
              {shared.files.map((f, i) => <p key={i}><b>{f.name}</b> <span className="soft">{fileSize(f.size)}</span></p>)}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            {busy ? <p role="status">{busy}</p> : (
              <>
                <ul className="rows">
                  {user && <li><span><b>My devices</b></span><button className="btn small" onClick={() => send(async () => listSessions().find((s) => s.personal) || saveMembership(await openMyDevices()))}>Send</button></li>}
                  {sessions.filter((s) => !s.personal).map((s) => (
                    <li key={s.sessionId}><span><b>Session {s.code}</b><small>Ends in {timeLeft(s.expiresAt)}</small></span><button className="btn small" onClick={() => send(async () => s)}>Send</button></li>
                  ))}
                  <li><span><b>A new session</b><small>You get a code for your other device.</small></span><button className="btn small quiet" onClick={() => send(async () => saveMembership(await createSession(false, 24)))}>Send</button></li>
                </ul>
                <h2>Or type a code</h2>
                <CodeInput label="Send" onJoin={async (code) => {
                  try {
                    const to = saveMembership(await joinByCode(code));
                    if (to.encrypted) { router.push(`/clipboard/${to.sessionId}`); return { ok: true }; }
                    await send(async () => to);
                    return { ok: true };
                  } catch (err) { return { ok: false, message: problem(err) }; }
                }} />
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}
