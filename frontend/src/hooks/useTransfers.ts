'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, getSocket } from '@/lib/socket';
import { iceServers } from '@/lib/api';
import { decryptText, encryptText } from '@/lib/crypto';
import { randomId } from '@/lib/device';
import { fileSize } from '@/lib/format';
import type { Membership } from '@/lib/sessions';

const CHUNK = 64 * 1024;
const BUFFER = 4 * 1024 * 1024;
const CONNECT_MS = 30_000;
export const MAX_DIRECT = 10 * 1024 ** 3;
// Without a way to write straight to disk the file has to fit in memory.
const MAX_IN_MEMORY = 1.5 * 1024 ** 3;

export interface Transfer {
  id: string;
  /** The other device's socket. */
  peer: string;
  direction: 'in' | 'out';
  name: string;
  size: number;
  label: string;
  state: 'offered' | 'connecting' | 'moving' | 'done' | 'failed';
  done: number;
  message?: string;
}

interface Link {
  pc: RTCPeerConnection;
  timer: ReturnType<typeof setTimeout>;
  stop: () => void;
}

/**
 * Large files, straight from browser to browser over WebRTC. The server only
 * introduces the two devices, and in an encrypted session it can't read even
 * that. Both tabs have to stay open until the file has arrived.
 */
export function useTransfers(membership: Membership | null, key: CryptoKey | null, encrypted: boolean) {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const files = useRef(new Map<string, File>());
  const links = useRef(new Map<string, Link>());
  const inbox = useRef(new Map<string, Promise<void>>());
  const now = useRef({ membership, key, encrypted });
  now.current = { membership, key, encrypted };

  const change = useCallback((id: string, peer: string, next: Partial<Transfer>) =>
    setTransfers((all) => all.map((t) => (t.id === id && t.peer === peer ? { ...t, ...next } : t))), []);

  const signal = useCallback(async (to: string, id: string, data: object) => {
    const { key, encrypted } = now.current;
    const text = JSON.stringify(data);
    await ask('p2p:signal', { to, id, data: encrypted && key ? await encryptText(key, text) : text });
  }, []);

  const close = useCallback((id: string, peer: string) => {
    const link = links.current.get(id + peer);
    if (!link) return;
    links.current.delete(id + peer);
    clearTimeout(link.timer);
    link.stop();
    link.pc.close();
  }, []);

  const fail = useCallback((id: string, peer: string, message: string) => {
    close(id, peer);
    setTransfers((all) => all.map((t) => (t.id === id && t.peer === peer && t.state !== 'done' ? { ...t, state: 'failed', message } : t)));
  }, [close]);

  const connect = useCallback(async (id: string, peer: string): Promise<Link> => {
    const servers = await iceServers(now.current.membership!).catch(() => []);
    const pc = new RTCPeerConnection({ iceServers: servers });
    const link: Link = {
      pc,
      stop: () => undefined,
      timer: setTimeout(() => fail(id, peer, 'The two devices could not reach each other. Try with both on the same Wi-Fi.'), CONNECT_MS),
    };
    links.current.set(id + peer, link);
    pc.onicecandidate = (e) => { if (e.candidate) signal(peer, id, { ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') clearTimeout(link.timer);
      if (pc.connectionState === 'failed' && links.current.has(id + peer)) fail(id, peer, 'The connection was lost. Send the file again.');
    };
    return link;
  }, [fail, signal]);

  // ---- Sending ----------------------------------------------------------------
  const startSending = useCallback(async (id: string, peer: string, label: string) => {
    const file = files.current.get(id);
    if (!file || links.current.has(id + peer)) return;
    setTransfers((all) => [
      { id, peer, direction: 'out', name: file.name, size: file.size, label, state: 'connecting', done: 0 },
      // The first row stood for "waiting"; each device that accepts gets its own.
      ...all.filter((t) => !(t.id === id && (t.peer === '' || t.peer === peer))),
    ]);
    const link = await connect(id, peer);
    const channel = link.pc.createDataChannel('file', { ordered: true });
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER / 4;
    let stopped = false;
    link.stop = () => { stopped = true; };
    channel.onopen = async () => {
      change(id, peer, { state: 'moving' });
      try {
        let shown = 0;
        for (let at = 0; at < file.size && !stopped; at += CHUNK) {
          if (channel.bufferedAmount > BUFFER) {
            await new Promise<void>((ok) => { channel.onbufferedamountlow = () => ok(); channel.onclose = () => ok(); });
          }
          if (stopped || channel.readyState !== 'open') return;
          channel.send(await file.slice(at, at + CHUNK).arrayBuffer());
          if (Date.now() - shown > 200) { shown = Date.now(); change(id, peer, { done: at }); }
        }
        if (!stopped) channel.send('end');
      } catch {
        fail(id, peer, 'The file could not be read. Choose it again.');
      }
    };
    // Only the other side knows that everything has arrived.
    channel.onmessage = (e) => { if (e.data === 'got') { change(id, peer, { state: 'done', done: file.size }); close(id, peer); } };
    await link.pc.setLocalDescription(await link.pc.createOffer());
    signal(peer, id, { sdp: link.pc.localDescription });
  }, [change, close, connect, fail, signal]);

  const offer = useCallback(async (file: File) => {
    if (file.size > MAX_DIRECT) return { ok: false, message: `${file.name} is over ${fileSize(MAX_DIRECT)}.` };
    const id = randomId();
    files.current.set(id, file);
    const { key, encrypted } = now.current;
    const answer = await ask('p2p:offer', { id, size: file.size, encrypted, name: encrypted && key ? await encryptText(key, file.name) : file.name });
    if (answer.ok) {
      setTransfers((all) => [{ id, peer: '', direction: 'out', name: file.name, size: file.size, label: '', state: 'offered', done: 0 }, ...all]);
    }
    return answer;
  }, []);

  // ---- Receiving ----------------------------------------------------------------
  const accept = useCallback(async (t: Transfer) => {
    let disk: any = null;
    if ('showSaveFilePicker' in window && t.size > 100 * 1024 * 1024) {
      try {
        disk = await (await (window as any).showSaveFilePicker({ suggestedName: t.name })).createWritable();
      } catch (err: any) {
        if (err?.name === 'AbortError') return; // changed their mind
      }
    }
    if (!disk && t.size > MAX_IN_MEMORY) {
      change(t.id, t.peer, { state: 'failed', message: 'This browser can\'t save a file this large. Use Chrome or Edge on a computer.' });
      return;
    }
    change(t.id, t.peer, { state: 'connecting' });
    const link = await connect(t.id, t.peer);
    link.stop = () => { disk?.abort().catch(() => undefined); };
    link.pc.ondatachannel = ({ channel }) => {
      channel.binaryType = 'arraybuffer';
      const parts: ArrayBuffer[] = [];
      let got = 0;
      let shown = 0;
      let writing = Promise.resolve();
      change(t.id, t.peer, { state: 'moving' });
      channel.onmessage = ({ data }) => {
        if (typeof data !== 'string') {
          got += data.byteLength;
          if (disk) writing = writing.then(() => disk.write(data)); else parts.push(data);
          writing.catch(() => fail(t.id, t.peer, 'The file could not be saved. Check the free space on this device.'));
          if (Date.now() - shown > 200) { shown = Date.now(); change(t.id, t.peer, { done: got }); }
          return;
        }
        writing = writing.then(async () => {
          if (got !== t.size) throw new Error('incomplete');
          if (disk) { await disk.close(); disk = null; } else save(new Blob(parts), t.name);
          link.stop = () => undefined;
          channel.send('got');
          change(t.id, t.peer, { state: 'done', done: got });
          setTimeout(() => close(t.id, t.peer), 3000); // lets "got" leave first
        });
        writing.catch(() => fail(t.id, t.peer, 'The file did not arrive in full. Ask for it again.'));
      };
    };
    signal(t.peer, t.id, { accept: true });
  }, [change, close, connect, fail, signal]);

  const dismiss = useCallback((t: Transfer) => {
    close(t.id, t.peer);
    if (t.peer && (t.state === 'connecting' || t.state === 'moving')) signal(t.peer, t.id, { cancel: true });
    if (!t.peer) files.current.delete(t.id);
    setTransfers((all) => all.filter((x) => x !== t && !(x.id === t.id && x.peer === t.peer)));
  }, [close, signal]);

  // ---- Messages from other devices ------------------------------------------------
  const ready = Boolean(membership) && (!encrypted || Boolean(key));
  useEffect(() => {
    if (!ready || typeof RTCPeerConnection === 'undefined') return;
    const socket = getSocket();
    const read = async (text: string) => (now.current.encrypted ? decryptText(now.current.key!, text) : text);

    const onOffer = async (o: { id: string; name: string; size: number; from: string; label: string }) => {
      const name = await read(o.name).catch(() => null);
      if (name === null) return;
      setTransfers((all) => [{ id: o.id, peer: o.from, direction: 'in', name, size: o.size, label: o.label, state: 'offered', done: 0 }, ...all]);
    };
    const handle = async (m: { from: string; label: string; id: string; data: string }) => {
      const data = JSON.parse(await read(m.data));
      if (data.accept) return startSending(m.id, m.from, m.label);
      if (data.cancel) return fail(m.id, m.from, `${m.label} stopped the transfer.`);
      const link = links.current.get(m.id + m.from);
      if (!link) return;
      if (data.ice) await link.pc.addIceCandidate(data.ice);
      if (data.sdp) {
        await link.pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === 'offer') {
          await link.pc.setLocalDescription(await link.pc.createAnswer());
          signal(m.from, m.id, { sdp: link.pc.localDescription });
        }
      }
    };
    // One at a time per device: a candidate must not overtake the description.
    const onSignal = (m: any) => {
      const before = inbox.current.get(m.from) || Promise.resolve();
      inbox.current.set(m.from, before.then(() => handle(m)).catch(() => undefined));
    };
    const onGone = ({ socketId }: { socketId: string }) => setTransfers((all) => {
      all.filter((t) => t.peer === socketId && t.state !== 'done').forEach((t) => close(t.id, t.peer));
      return all.map((t) => (t.peer === socketId && t.state !== 'done' && t.state !== 'failed' ? { ...t, state: 'failed', message: `${t.label} left.` } : t));
    });
    socket.on('p2p:offer', onOffer);
    socket.on('p2p:signal', onSignal);
    socket.on('p2p:gone', onGone);
    return () => {
      socket.off('p2p:offer', onOffer);
      socket.off('p2p:signal', onSignal);
      socket.off('p2p:gone', onGone);
    };
  }, [ready, close, fail, signal, startSending]);

  useEffect(() => {
    const open = links.current;
    return () => { open.forEach((l) => { clearTimeout(l.timer); l.stop(); l.pc.close(); }); open.clear(); };
  }, []);

  // Closing the tab would cut a transfer short.
  const busy = transfers.some((t) => t.state === 'moving' || t.state === 'connecting');
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [busy]);

  return { transfers, offer, accept, dismiss };
}

export function save(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
