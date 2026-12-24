'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useSession } from '@/hooks/useSession';
import { OpenedItem, openItem, useOpened } from '@/hooks/useOpened';
import { useTransfers } from '@/hooks/useTransfers';
import { saveSnippet } from '@/lib/auth';
import { problem } from '@/lib/api';
import { paperOf } from '@/lib/device';
import { kindOf, timeLeft } from '@/lib/format';
import TopBar from '@/components/TopBar';
import CodeInput from '@/components/CodeInput';
import Composer from '@/components/Composer';
import DiffChecker from '@/components/DiffChecker';
import Rail from '@/components/Rail';
import Slip, { Revealed } from '@/components/Slip';
import Transfers from '@/components/Transfers';
import { NearbyRequests } from '@/components/Nearby';
import { useToasts } from '@/components/Toasts';

export default function SessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { notify, view } = useToasts();
  const api = useSession(sessionId, notify);
  const { session, membership, key, items } = api;
  const opened = useOpened(items, key);
  const transfers = useTransfers(api.stage === 'ready' ? membership : null, key, Boolean(session?.encrypted));
  const [query, setQuery] = useState('');
  const [revealed, setRevealed] = useState<OpenedItem | null>(null);
  const [watching, setWatching] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [, tick] = useState(0);

  // Keeps "2 min ago" and the time left right.
  const last = session && session.expiresAt - Date.now() < 3_600_000;
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), last ? 1000 : 20_000);
    return () => clearInterval(timer);
  }, [last]);

  // Browsers only let a page read the clipboard while it is in front.
  const copied = useRef<string | null>(null);
  const send = useRef(api.send);
  send.current = api.send;
  useEffect(() => {
    if (!watching) { copied.current = null; return; }
    const timer = setInterval(async () => {
      if (!document.hasFocus()) return;
      const text = await navigator.clipboard.readText().catch(() => null);
      if (!text?.trim() || text === copied.current) return;
      // What was there before switching this on is not sent.
      const first = copied.current === null;
      copied.current = text;
      if (!first) send.current({ type: kindOf(text), content: text });
    }, 2000);
    return () => clearInterval(timer);
  }, [watching]);

  if (api.stage === 'joining') return <><TopBar /><main className="narrow"><p className="soft">Opening the session</p></main>{view}</>;
  if (api.stage === 'ended') {
    return (
      <>
        <TopBar />
        <main className="narrow">
          <h1>Session closed</h1>
          <p>{api.message}</p>
          <Link href="/" className="btn">Start a new one</Link>
        </main>
      </>
    );
  }
  if (api.stage === 'outside') {
    return (
      <>
        <TopBar />
        <main className="narrow">
          <h1>Join this session</h1>
          <p>{api.message || 'Type the 6-digit code shown on a device that is already in it.'}</p>
          <CodeInput onJoin={api.enterCode} />
        </main>
      </>
    );
  }
  if (!session || !membership) return null;

  const words = query.trim().toLowerCase();
  const found = words
    ? opened.filter((i) => [i.type === 'text' || i.type === 'url' ? i.content : '', i.fileName, i.description, i.deviceLabel].some((t) => t?.toLowerCase().includes(words)))
    : opened;
  const shown = [...found.filter((i) => i.pinned), ...found.filter((i) => !i.pinned)];

  async function reveal(item: OpenedItem) {
    const answer = await api.act('clipboard:reveal', { itemId: item.id });
    if (!answer.ok) return null;
    const plain = answer.item.encrypted && key ? await openItem(answer.item, key) : answer.item;
    api.setItems((all) => all.filter((i) => i.id !== item.id));
    setRevealed(plain);
    return plain;
  }

  return (
    <>
      <TopBar>
        <span className={`live${api.connected ? '' : ' off'}`} role="status">{api.connected ? 'Live' : 'Reconnecting'}</span>
        {!session.personal && <span className="ends">Ends in <b>{timeLeft(session.expiresAt)}</b></span>}
        <button type="button" onClick={async () => {
          if (session.personal) { router.push('/'); return; }
          await api.leave();
          router.push('/');
        }}>{session.personal ? 'Home' : 'Leave'}</button>
      </TopBar>
      <main className={`session${api.devices.filter((d) => d.online).length < 2 && !session.personal ? ' alone' : ''}`}>
        <div className="work">
          {!session.encrypted && !session.personal && <NearbyRequests membership={membership} notify={notify} />}
          {api.locked ? <KeyForm onKey={api.enterKey} /> : (
            <>
              <Composer membership={membership} encryptionKey={session.encrypted ? key : null} onSend={api.send} onLargeFile={transfers.offer} />
              <Transfers api={transfers} />
              <DiffChecker api={api} notify={notify} />
            </>
          )}
          <div className="list-head">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search items" aria-label="Search items" />
            {!api.locked && !api.diff?.open && <button className="btn small quiet" onClick={() => api.act('diff:open')}>Compare texts</button>}
            {api.isHost && items.some((i) => !i.pinned) && (
              <button className={`btn small ${confirmClear ? 'danger' : 'quiet'}`} onBlur={() => setConfirmClear(false)} onClick={() => {
                if (!confirmClear) { setConfirmClear(true); return; }
                setConfirmClear(false);
                api.act('clipboard:clear');
              }}>{confirmClear ? 'Delete all but pinned?' : 'Clear all'}</button>
            )}
          </div>
          {!shown.length ? (
            <p className="empty">{words ? 'Nothing matches your search.' : api.locked && items.length ? 'Enter the key to read what is here.' : 'Nothing here yet. What you send appears on every connected device.'}</p>
          ) : (
            <ul className="slips">
              {shown.map((item) => (
                <Slip
                  key={item.id}
                  item={item}
                  membership={membership}
                  encryptionKey={key}
                  paper={paperOf(item.senderId, api.devices)}
                  isMine={item.senderId === membership.memberId}
                  mayChange={api.isHost || item.senderId === membership.memberId}
                  canSave={Boolean(user) && !item.encrypted}
                  onPin={(pinned) => api.act('clipboard:pin', { itemId: item.id, pinned })}
                  onDelete={() => api.act('clipboard:delete', { itemId: item.id })}
                  onEdit={(type, content) => api.edit(item.id, type, content)}
                  onReveal={() => reveal(item)}
                  onSave={() => saveSnippet({
                    type: item.type, content: item.content, fileName: item.fileName, fileUrl: item.fileUrl, mimeType: item.mimeType,
                    description: item.description, sessionId: membership.sessionId, memberToken: membership.token,
                  }).then(() => ({ ok: true }), (err) => ({ ok: false, message: problem(err) }))}
                  notify={notify}
                />
              ))}
            </ul>
          )}
        </div>
        <Rail api={api} notify={notify} watching={watching} onWatch={setWatching} />
      </main>
      {revealed && <Revealed item={revealed} onClose={() => setRevealed(null)} />}
      {view}
    </>
  );
}

function KeyForm({ onKey }: { onKey: (key: string) => Promise<{ ok: boolean; message?: string }> }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  return (
    <form className="sheet key-form" onSubmit={async (e) => { e.preventDefault(); const r = await onKey(value); if (!r.ok) setError(r.message!); }}>
      <h2>This session is end-to-end encrypted</h2>
      <p>Paste the key from a device that is already in it. There, choose &ldquo;Copy key&rdquo; next to the code. Scanning the QR code instead brings the key along.</p>
      <div className="code-row">
        <input value={value} onChange={(e) => { setValue(e.target.value); setError(''); }} aria-label="Session key" placeholder="Session key" autoComplete="off" />
        <button className="btn">Unlock</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
