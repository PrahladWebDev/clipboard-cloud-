'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Wifi } from 'lucide-react';
import { getSocket } from '@/lib/socket';
import { detectDeviceLabel, getOrCreateDeviceId } from '@/lib/device';

interface Peer {
  socketId: string;
  label: string;
}

export default function NearbyDevices() {
  const router = useRouter();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [sessions, setSessions] = useState<{ sessionId: string; count: number; names: string[] }[]>([]);
  const [waiting, setWaiting] = useState<string | null>(null); // 'all' or socketId
  const [incoming, setIncoming] = useState<{ requestId: string; fromLabel: string }[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const socket = getSocket();
    const announce = () =>
      socket.emit('nearby:announce', {
        deviceId: getOrCreateDeviceId(),
        label: detectDeviceLabel(),
      });

    const onList = (l: { devices: Peer[]; sessions: { sessionId: string; count: number; names: string[] }[] }) => {
      setPeers(l.devices);
      setSessions(l.sessions);
    };
    const onRequest = (r: { requestId: string; fromLabel: string }) =>
      setIncoming((prev) => [...prev.filter((x) => x.requestId !== r.requestId), r]);
    const onAccepted = ({ sessionId }: { sessionId: string }) => {
      router.push(`/clipboard/${sessionId}`);
    };
    const onDeclined = ({ byLabel }: { byLabel: string }) => {
      setMsg(`${byLabel} declined.`);
      setTimeout(() => setMsg(''), 3000);
    };

    socket.on('nearby:list', onList);
    socket.on('nearby:request', onRequest);
    socket.on('nearby:accepted', onAccepted);
    socket.on('nearby:declined', onDeclined);
    socket.on('connect', announce);
    if (socket.connected) announce();

    return () => {
      socket.emit('nearby:leave');
      socket.off('nearby:list', onList);
      socket.off('nearby:request', onRequest);
      socket.off('nearby:accepted', onAccepted);
      socket.off('nearby:declined', onDeclined);
      socket.off('connect', announce);
    };
  }, [router]);

  function send(ids: string[], key: string) {
    setWaiting(key);
    getSocket().emit('nearby:connect', { toSocketIds: ids });
    // Stop "waiting" if nobody answers.
    setTimeout(() => setWaiting((w) => (w === key ? null : w)), 60_000);
  }

  function joinSession(sessionId: string) {
    setWaiting(sessionId);
    getSocket().emit('nearby:joinSession', { sessionId });
    setTimeout(() => setWaiting((w) => (w === sessionId ? null : w)), 60_000);
  }

  function respond(requestId: string, accept: boolean) {
    getSocket().emit('nearby:respond', { requestId, accept }, (res: { ok: boolean; expired?: boolean }) => {
      if (res && !res.ok) {
        setMsg('Request expired.');
        setTimeout(() => setMsg(''), 3000);
      }
    });
    setIncoming((prev) => prev.filter((x) => x.requestId !== requestId));
  }

  return (
    <section className="lp-section">
      <h2 className="lp-h2">
        <Wifi size={20} style={{ verticalAlign: -3, marginRight: 8 }} />
        Nearby devices
      </h2>

      {incoming.map((r) => (
        <div key={r.requestId} className="card" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span><b>{r.fromLabel}</b> wants to connect</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => respond(r.requestId, true)}>Accept</button>
            <button className="btn secondary" onClick={() => respond(r.requestId, false)}>Decline</button>
          </span>
        </div>
      ))}

      {peers.length > 1 && (
        <div style={{ textAlign: 'center', marginBottom: 12 }}>
          <button
            className="btn lp-btn"
            disabled={waiting !== null}
            onClick={() => send(peers.map((p) => p.socketId), 'all')}
          >
            {waiting === 'all' ? (
              <><Loader2 size={16} className="lp-spin" /> Waiting…</>
            ) : (
              `Connect all (${peers.length})`
            )}
          </button>
        </div>
      )}

      {sessions.map((x) => (
        <div key={x.sessionId} className="card" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            Active session · <b>{x.count}</b> device{x.count > 1 ? 's' : ''}
            <br />
            <small style={{ color: 'var(--text-dim)' }}>{x.names.join(', ')}</small>
          </span>
          <button className="btn" disabled={waiting !== null} onClick={() => joinSession(x.sessionId)}>
            {waiting === x.sessionId ? (<><Loader2 size={16} className="lp-spin" /> Waiting…</>) : 'Join'}
          </button>
        </div>
      ))}

      {peers.length === 0 && sessions.length === 0 ? (
        <p style={{ color: 'var(--text-dim)', textAlign: 'center' }}>
          No devices found. Open this page on another device on the same Wi-Fi.
        </p>
      ) : peers.length === 0 ? null : (
        <div className="lp-grid lp-grid--3">
          {peers.map((p) => (
            <div key={p.socketId} className="lp-feature">
              <h3>{p.label}</h3>
              <button
                className="btn lp-btn"
                disabled={waiting !== null}
                onClick={() => send([p.socketId], p.socketId)}
              >
                {waiting === p.socketId ? (
                  <><Loader2 size={16} className="lp-spin" /> Waiting…</>
                ) : (
                  'Connect'
                )}
              </button>
            </div>
          ))}
        </div>
      )}
      {msg && <p style={{ textAlign: 'center', color: 'var(--text-dim)' }}>{msg}</p>}
    </section>
  );
}
