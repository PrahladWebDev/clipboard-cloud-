'use client';

import { useEffect, useState } from 'react';
import { getSocket } from '@/lib/socket';
import { detectDeviceLabel, getOrCreateDeviceId } from '@/lib/device';

// Runs inside a session page: makes this session visible to nearby devices
// and lets members approve "join" requests. Not offered for encrypted
// sessions, because the key must not travel through the server.
export default function NearbyHost({
  sessionId,
  enabled,
}: {
  sessionId: string;
  enabled: boolean;
}) {
  const [requests, setRequests] = useState<{ requestId: string; fromLabel: string }[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    const announce = () =>
      socket.emit('nearby:announce', {
        deviceId: getOrCreateDeviceId(),
        label: detectDeviceLabel(),
        sessionId,
      });
    const onReq = (r: { requestId: string; fromLabel: string }) =>
      setRequests((prev) => [...prev.filter((x) => x.requestId !== r.requestId), r]);

    socket.on('nearby:joinRequest', onReq);
    socket.on('connect', announce);
    if (socket.connected) announce();

    return () => {
      socket.emit('nearby:leave');
      socket.off('nearby:joinRequest', onReq);
      socket.off('connect', announce);
    };
  }, [sessionId, enabled]);

  function respond(requestId: string, accept: boolean) {
    getSocket().emit('nearby:respondJoin', { requestId, accept });
    setRequests((prev) => prev.filter((x) => x.requestId !== requestId));
  }

  if (!requests.length) return null;
  return (
    <>
      {requests.map((r) => (
        <div
          key={r.requestId}
          className="card"
          style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          <span><b>{r.fromLabel}</b> wants to join this session</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => respond(r.requestId, true)}>Accept</button>
            <button className="btn secondary" onClick={() => respond(r.requestId, false)}>Decline</button>
          </span>
        </div>
      ))}
    </>
  );
}
