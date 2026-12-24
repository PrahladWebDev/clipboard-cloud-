'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, Answer, getSocket } from '@/lib/socket';
import { joinByCode, lookUpSession, problem } from '@/lib/api';
import { deviceLabel, randomId } from '@/lib/device';
import { forgetSession, getMembership, Membership, saveMembership } from '@/lib/sessions';
import { importKeyFromBase64, sealItem } from '@/lib/crypto';
import { dequeue, enqueue, getQueue } from '@/lib/offlineQueue';
import type { ClipboardItem, Device, DiffState, Draft, Result, SessionInfo } from '@/lib/types';

/**
 * joining: finding out · ready: in · outside: needs a code
 * ended: over, or removed (see `message`)
 */
export type Stage = 'joining' | 'ready' | 'outside' | 'ended';

export function useSession(sessionId: string, notify: (text: string) => void) {
  const [stage, setStage] = useState<Stage>('joining');
  const [message, setMessage] = useState('');
  const [membership, setMembership] = useState<Membership | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [items, setItems] = useState<ClipboardItem[]>([]);
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [connected, setConnected] = useState(false);
  const [key, setKey] = useState<CryptoKey | null>(null);
  const tell = useRef(notify);
  tell.current = notify;

  const end = useCallback((text: string) => {
    forgetSession(sessionId);
    setMembership(null);
    setMessage(text);
    setStage('ended');
  }, [sessionId]);

  // ---- Getting in: a stored membership, or the code from a scanned link ------
  useEffect(() => {
    let gone = false;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const linkKey = url.hash.startsWith('#k=') ? decodeURIComponent(url.hash.slice(3)) : null;
    (async () => {
      let mine = getMembership(sessionId);
      if (!mine && code) {
        try {
          mine = await joinByCode(code);
          if (mine.sessionId !== sessionId) { window.location.replace(`/clipboard/${mine.sessionId}`); saveMembership(mine); return; }
        } catch (err) {
          if (!gone) { setMessage(problem(err)); setStage('outside'); }
          return;
        }
      }
      if (gone) { if (mine) saveMembership(mine); return; }
      if (!mine) {
        lookUpSession(sessionId)
          .then(() => !gone && setStage('outside'))
          .catch((err) => !gone && (err?.response?.status === 404 ? end('This session has ended.') : setStage('outside')));
        return;
      }
      mine = saveMembership(linkKey ? { ...mine, key: linkKey } : mine);
      // The code and key are stored now; keep them out of the address bar and history.
      if (code || linkKey) window.history.replaceState(null, '', url.pathname);
      if (mine.key) await importKeyFromBase64(mine.key).then((k) => !gone && setKey(k)).catch(() => undefined);
      if (!gone) setMembership(mine);
    })();
    return () => { gone = true; };
  }, [sessionId, end]);

  /** For devices that came by address only. */
  const enterCode = useCallback(async (code: string): Promise<Result> => {
    try {
      const joined = saveMembership(await joinByCode(code));
      if (joined.sessionId !== sessionId) window.location.assign(`/clipboard/${joined.sessionId}`);
      else { setStage('joining'); setMembership(joined); }
      return { ok: true };
    } catch (err) {
      return { ok: false, message: problem(err) };
    }
  }, [sessionId]);

  const enterKey = useCallback(async (text: string): Promise<Result> => {
    try {
      const value = text.trim();
      setKey(await importKeyFromBase64(value));
      const mine = getMembership(sessionId);
      if (mine) saveMembership({ ...mine, key: value });
      return { ok: true };
    } catch {
      return { ok: false, message: 'That is not a session key. Copy it again from the other device.' };
    }
  }, [sessionId]);

  // ---- Live connection --------------------------------------------------------
  const token = membership?.token;
  useEffect(() => {
    if (!token) return;
    const socket = getSocket();
    let gone = false;

    async function join() {
      const answer = await ask('room:join', { sessionId, token, deviceLabel: deviceLabel() });
      if (gone) return;
      if (!answer.ok) {
        if (answer.status === 401 || answer.status === 404) end(answer.message!);
        else tell.current(answer.message!);
        return;
      }
      setSession(answer.session);
      setItems(answer.items);
      setDiff(answer.diff);
      setConnected(true);
      setStage('ready');
      const waiting = getQueue(sessionId);
      for (const { id, ...item } of waiting) {
        const sent = await ask('clipboard:push', item);
        // A refusal won't change by trying again; no answer might.
        if (sent.ok || sent.status) dequeue(sessionId, id);
        if (!sent.ok) { tell.current(sent.message!); break; }
      }
      if (waiting.length && !getQueue(sessionId).length) tell.current(`Sent ${waiting.length} item${waiting.length > 1 ? 's' : ''} from while you were offline.`);
    }

    const on: Record<string, (data: any) => void> = {
      connect: join,
      disconnect: () => setConnected(false),
      'history:sync': setItems,
      'clipboard:new': (item: ClipboardItem) => setItems((all) => [item, ...all.filter((i) => i.id !== item.id)]),
      'clipboard:burned': ({ itemId, by }) => {
        setItems((all) => all.filter((i) => i.id !== itemId));
        tell.current(`${by} opened the one-time item.`);
      },
      'devices:update': setDevices,
      'device:joined': ({ label }) => tell.current(`${label} joined.`),
      'device:kicked': () => end('Another device removed this one from the session.'),
      'session:update': (s: SessionInfo) => {
        setSession(s);
        const mine = getMembership(sessionId);
        if (mine) saveMembership({ ...mine, expiresAt: s.expiresAt, code: s.code });
      },
      'diff:state': setDiff,
    };
    Object.entries(on).forEach(([event, handler]) => socket.on(event, handler));
    if (socket.connected) join();
    return () => {
      gone = true;
      Object.entries(on).forEach(([event, handler]) => socket.off(event, handler));
    };
  }, [sessionId, token, end]);

  // The server stops answering at the same moment.
  const expiresAt = session?.expiresAt;
  useEffect(() => {
    if (!expiresAt || stage !== 'ready') return;
    const check = setInterval(() => { if (Date.now() >= expiresAt) end('This session has reached its end time. Everything in it has been deleted.'); }, 1000);
    return () => clearInterval(check);
  }, [expiresAt, stage, end]);

  // ---- Actions -------------------------------------------------------------------
  const encrypted = Boolean(session?.encrypted);

  const send = useCallback(async (draft: Draft): Promise<Result> => {
    if (encrypted && !key) return { ok: false, message: 'Enter the session key first.' };
    const item = encrypted && key ? await sealItem(key, draft) : draft;
    if (!getSocket().connected) {
      enqueue(sessionId, { ...item, id: randomId() });
      tell.current('You are offline. This will be sent when you are back.');
      return { ok: true };
    }
    return ask('clipboard:push', item);
  }, [encrypted, key, sessionId]);

  const edit = useCallback(async (itemId: string, type: 'text' | 'url', content: string): Promise<Result> => {
    const sealed = encrypted && key ? await sealItem(key, { type, content }) : { content };
    return ask('clipboard:edit', { itemId, type, content: sealed.content });
  }, [encrypted, key]);

  /** Any other request; a refusal is shown to the person. */
  const act = useCallback(async (event: string, payload: object = {}): Promise<Answer> => {
    const answer = await ask(event, payload);
    if (!answer.ok) tell.current(answer.message!);
    return answer;
  }, []);

  const leave = useCallback(async () => {
    await ask('device:leave');
    forgetSession(sessionId);
  }, [sessionId]);

  const me = devices.find((d) => d.memberId === membership?.memberId) || null;
  return {
    stage, message, membership, session, devices, items, setItems, diff, connected, key, me,
    isHost: Boolean(me?.isHost), locked: encrypted && !key,
    enterCode, enterKey, send, edit, act, leave,
  };
}

export type SessionApi = ReturnType<typeof useSession>;
