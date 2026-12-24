'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { DURATIONS } from '@/lib/durations';
import { deviceLabel, paperOf, setDeviceLabel } from '@/lib/device';
import { notificationsOn, pushSupported, turnOffNotifications, turnOnNotifications } from '@/lib/push';
import type { SessionApi } from '@/hooks/useSession';

/** Everything about the session itself: pairing, devices and settings. */
export default function Rail({ api, notify, watching, onWatch }: {
  api: SessionApi;
  notify: (text: string) => void;
  watching: boolean;
  onWatch: (on: boolean) => void;
}) {
  const session = api.session!;
  const online = api.devices.filter((d) => d.online).length;
  const alone = online < 2;
  const [showCode, setShowCode] = useState(false);
  const codeOpen = !session.personal && !session.locked && (alone || showCode);

  return (
    <aside className="rail">
      {!session.personal && (
        <section className="pair">
          <div className="section-head">
            <h2>{session.locked ? 'Session locked' : alone ? 'Connect another device' : 'Add a device'}</h2>
            {!alone && !session.locked && <button className="link" onClick={() => setShowCode(!showCode)} aria-expanded={showCode}>{showCode ? 'Hide code' : 'Show code'}</button>}
          </div>
          {session.locked && <p className="soft">No new devices can join.</p>}
          {codeOpen && <PairCode api={api} notify={notify} />}
        </section>
      )}

      <section>
        <h2>Devices</h2>
        <ul className="devices">
          {api.devices.map((d) => {
            const isMe = d.memberId === api.membership?.memberId;
            return (
              <li key={d.memberId} data-paper={paperOf(d.memberId, api.devices)} className={d.online ? '' : 'away'}>
                <i aria-hidden="true" />
                {isMe ? <Rename api={api} label={d.label} /> : <span><b>{d.label}</b><small>{[d.isHost && !session.personal ? 'Host' : '', d.online ? '' : 'Away'].filter(Boolean).join(', ')}</small></span>}
                {api.isHost && !isMe && <button className="link" onClick={() => api.act('device:kick', { memberId: d.memberId })} aria-label={`Remove ${d.label}`}>Remove</button>}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h2>On this device</h2>
        <Notify sessionId={session.sessionId} notify={notify} />
        <label className="check">
          <input type="checkbox" checked={watching} onChange={(e) => onWatch(e.target.checked)} />
          <span>Send whatever I copy<small>While this tab is in front.</small></span>
        </label>
      </section>

      {!session.personal && api.isHost && (
        <section>
          <h2>Session</h2>
          <fieldset className="choice">
            <legend>End it, counting from now, in</legend>
            {DURATIONS.map((d) => <button type="button" key={d.hours} onClick={async () => { if ((await api.act('session:duration', { hours: d.hours })).ok) notify(`The session now ends in ${d.label}.`); }}>{d.label}</button>)}
          </fieldset>
          <div className="actions">
            <button className="btn small quiet" onClick={() => api.act('session:lock', { locked: !session.locked })}>{session.locked ? 'Unlock' : 'Lock'}</button>
            <button className="btn small quiet" onClick={async () => { if ((await api.act('session:newCode')).ok) notify('New code made. The old one no longer works.'); }}>New code</button>
          </div>
        </section>
      )}
    </aside>
  );
}

function PairCode({ api, notify }: { api: SessionApi; notify: (text: string) => void }) {
  const session = api.session!;
  const key = api.membership?.key;
  const [qr, setQr] = useState('');
  // The key travels after the #, which browsers never send to a server.
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/clipboard/${session.sessionId}?code=${session.code}${key ? `#k=${encodeURIComponent(key)}` : ''}`;
  useEffect(() => { QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#1d2b6b', light: '#ffffff' } }).then(setQr).catch(() => undefined); }, [link]);

  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => notify(`${what} copied.`)).catch(() => notify('Your browser blocked copying.'));
  return (
    <div className="pair-code">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img src={qr} alt="QR code that opens this session" width={168} height={168} />}
      <div>
        <p className="code" aria-label={`Code ${session.code}`}>{session.code?.slice(0, 3)} {session.code?.slice(3)}</p>
        <p className="soft">Scan it with your phone&rsquo;s camera, or type the code on the home page.</p>
        <div className="actions">
          <button className="btn small quiet" onClick={() => copy(link, 'Link')}>Copy link</button>
          {key && <button className="btn small quiet" onClick={() => copy(key, 'Key')}>Copy key</button>}
        </div>
        {key && <p className="soft">With the code alone, the other device also needs the key.</p>}
      </div>
    </div>
  );
}

function Rename({ api, label }: { api: SessionApi; label: string }) {
  const [name, setName] = useState<string | null>(null);
  if (name === null) {
    return <><span><b>{label}</b><small>This device{api.isHost && !api.session?.personal ? ', host' : ''}</small></span><button className="link" onClick={() => setName(label)}>Rename</button></>;
  }
  return (
    <form className="rename" onSubmit={async (e) => {
      e.preventDefault();
      setDeviceLabel(name); // empty goes back to the made-up name
      await api.act('device:rename', { label: deviceLabel() });
      setName(null);
    }}>
      <input value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setName(null); }} aria-label="Name of this device" placeholder="e.g. Office laptop" />
      <button className="btn small">Save</button>
    </form>
  );
}

function Notify({ sessionId, notify }: { sessionId: string; notify: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const [can, setCan] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setCan(pushSupported()); setOn(notificationsOn(sessionId)); }, [sessionId]);
  if (!can) return null;
  return (
    <label className="check">
      <input type="checkbox" checked={on} disabled={busy} onChange={async (e) => {
        const want = e.target.checked;
        setBusy(true);
        const result = await (want ? turnOnNotifications(sessionId) : turnOffNotifications(sessionId));
        setBusy(false);
        if (result.ok || !want) setOn(want); else notify(result.message!);
      }} />
      <span>Notify me about new items<small>Even when this tab is closed. It never shows the content.</small></span>
    </label>
  );
}
