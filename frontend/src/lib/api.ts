import axios from 'axios';
import type { ClipboardItem, Draft } from './types';
import type { Membership } from './sessions';
import { deviceLabel } from './device';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
export const MAX_FILE_MB = 50;
export const MAX_TEXT = 500_000;

const api = axios.create({ baseURL: `${API_URL}/api` });

/** What to tell the person when a request fails. */
export function problem(err: any, fallback = 'Something went wrong. Try again.'): string {
  if (err?.response?.status === 429) return 'Too many tries. Wait a minute, then try again.';
  if (err?.response?.status === 413) return `That file is over ${MAX_FILE_MB} MB.`;
  const message = err?.response?.data?.message;
  if (message) return Array.isArray(message) ? message[0] : message;
  return err?.isAxiosError && !err.response ? 'Could not reach the server. Check your connection and try again.' : fallback;
}

export async function createSession(encrypted: boolean, hours: number): Promise<Membership> {
  return (await api.post('/pairing/create', { encrypted, hours, deviceLabel: deviceLabel() })).data;
}

export async function joinByCode(code: string): Promise<Membership> {
  return (await api.post('/pairing/join', { code, deviceLabel: deviceLabel() })).data;
}

export async function lookUpSession(sessionId: string): Promise<{ encrypted: boolean; locked: boolean }> {
  return (await api.get(`/pairing/${encodeURIComponent(sessionId)}`)).data;
}

const headers = (m: Membership) => ({ 'x-session-id': m.sessionId, 'x-member-token': m.token });

export async function sendItem(m: Membership, item: Draft & { encrypted?: boolean }): Promise<ClipboardItem> {
  return (await api.post('/clipboard/items', item, { headers: headers(m) })).data;
}

export async function iceServers(m: Membership): Promise<RTCIceServer[]> {
  return (await api.get('/clipboard/ice', { headers: headers(m) })).data.iceServers;
}

export async function pushPublicKey(): Promise<string | null> {
  return (await api.get('/push/key')).data.publicKey;
}

export async function uploadFile(m: Membership, file: Blob, name: string, onProgress?: (pct: number) => void) {
  const form = new FormData();
  form.append('file', file, name);
  const { data } = await api.post('/files/upload', form, {
    headers: headers(m),
    onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
  });
  return data as { fileName: string; mimeType: string; size: number; fileUrl: string };
}

export function fileLink(m: Membership, fileUrl: string, download = false) {
  const query = new URLSearchParams({ sessionId: m.sessionId, t: m.token });
  if (download) query.set('download', '1');
  return `${API_URL}${fileUrl}?${query}`;
}
