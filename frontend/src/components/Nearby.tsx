'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ask, getSocket } from '@/lib/socket';
import { deviceLabel, getOrCreateDeviceId } from '@/lib/device';
import { Membership, saveMembership } from '@/lib/sessions';

interface Peer { socketId: string; label: string }
interface Around { sessionId: string; count: number; names: string[] }
interface Request { requestId: string; fromLabel: string }

/** Devices on the same Wi-Fi that have this page open. */
export function NearbyDevices({ notify }: { notify: (text: string) => void }) {
  const router = useRouter();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [around, setAround] = useState<Around[]>([]);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [requests, setRequests] = useState<Request[]>([]);

  useEffect(() => {
    const socket = getSocket();
    const announce = () => socket.emit('nearby:announce', { deviceId: getOrCreateDeviceId(), label: deviceLabel() });
    const on: Record<string, (d: any) => void> = {
      connect: announce,
      'nearby:list': (l: { devices: Peer[]; sessions: Around[] }) => { setPeers(l.devices); setAround(l.sessions); },
      'nearby:request': (r: Request) => setRequests((all) => [...all.filter((x) => x.requestId !== r.requestId), r]),
      'nearby:accepted': (m: Membership) => { saveMembership(m); router.push(`/clipboard/${m.sessionId}`); },
      'nearby:declined': ({ byLabel }: { byLabel: string }) => { setWaiting(null); notify(`${byLabel} said no.`); },
    };
    Object.entries(on).forEach(([event, handler]) => socket.on(event, handler));
    if (socket.connected) announce();
    return () => {
      socket.emit('nearby:leave');
      Object.entries(on).forEach(([event, handler]) => socket.off(event, handler));
    };
  }, [router, notify]);

  async function request(id: string, event: string, payload: object) {
    setWaiting(id);
    const answer = await ask(event, payload);
    if (!answer.ok) { setWaiting(null); notify('That device is no longer nearby.'); return; }
    setTimeout(() => setWaiting((w) => (w === id ? null : w)), 60_000); // nobody answered
  }
  async function respond(requestId: string, accept: boolean) {
    setRequests((all) => all.filter((x) => x.requestId !== requestId));
    const answer = await ask('nearby:respond', { requestId, accept });
    if (!answer.ok && accept) notify('That request is no longer open.');
  }

  return (
    <div>
      {requests.map((r) => <RequestCard key={r.requestId} text={<><b>{r.fromLabel}</b> wants to connect.</>} onAnswer={(yes) => respond(r.requestId, yes)} />)}
      {!peers.length && !around.length ? (
        <p className="soft">None right now. Open this page on another device on the same Wi-Fi and it shows up here.</p>
      ) : (
        <ul className="rows">
          {around.map((s) => (
            <li key={s.sessionId}>
              <span><b>Open session</b><small>{s.names.join(', ')}</small></span>
              <button className="btn small quiet" disabled={waiting !== null} onClick={() => request(s.sessionId, 'nearby:joinSession', { sessionId: s.sessionId })}>
                {waiting === s.sessionId ? 'Waiting for a yes' : 'Ask to join'}
              </button>
            </li>
          ))}
          {peers.map((p) => (
            <li key={p.socketId}>
              <span><b>{p.label}</b></span>
              <button className="btn small quiet" disabled={waiting !== null} onClick={() => request(p.socketId, 'nearby:connect', { toSocketIds: [p.socketId] })}>
                {waiting === p.socketId ? 'Waiting for a yes' : 'Connect'}
              </button>
            </li>
          ))}
          {peers.length > 1 && (
            <li>
              <span>All {peers.length} devices at once</span>
              <button className="btn small" disabled={waiting !== null} onClick={() => request('all', 'nearby:connect', { toSocketIds: peers.map((p) => p.socketId) })}>
                {waiting === 'all' ? 'Waiting for a yes' : 'Connect all'}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export function RequestCard({ text, onAnswer }: { text: React.ReactNode; onAnswer: (yes: boolean) => void }) {
  return (
    <div className="request" role="alert">
      <span>{text}</span>
      <span className="actions">
        <button className="btn small" onClick={() => onAnswer(true)}>Accept</button>
        <button className="btn small quiet" onClick={() => onAnswer(false)}>Decline</button>
      </span>
    </div>
  );
}

/** Inside a session: lets devices nearby ask to join it. */
export function NearbyRequests({ membership, notify }: { membership: Membership; notify: (text: string) => void }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const { sessionId, token } = membership;

  useEffect(() => {
    const socket = getSocket();
    const announce = () => socket.emit('nearby:announce', { deviceId: getOrCreateDeviceId(), label: deviceLabel(), sessionId, token });
    const onRequest = (r: Request) => setRequests((all) => [...all.filter((x) => x.requestId !== r.requestId), r]);
    socket.on('nearby:joinRequest', onRequest);
    socket.on('connect', announce);
    if (socket.connected) announce();
    return () => {
      socket.emit('nearby:leave');
      socket.off('nearby:joinRequest', onRequest);
      socket.off('connect', announce);
    };
  }, [sessionId, token]);

  async function respond(requestId: string, accept: boolean) {
    setRequests((all) => all.filter((x) => x.requestId !== requestId));
    const answer = await ask('nearby:respondJoin', { requestId, accept });
    if (!answer.ok && accept) notify(answer.message || 'That request is no longer open.');
  }

  return <>{requests.map((r) => <RequestCard key={r.requestId} text={<><b>{r.fromLabel}</b> wants to join this session.</>} onAnswer={(yes) => respond(r.requestId, yes)} />)}</>;
}
