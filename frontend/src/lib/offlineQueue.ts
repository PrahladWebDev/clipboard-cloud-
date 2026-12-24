/**
 * Holds what was sent while offline, in localStorage, so a refresh or a short
 * network drop doesn't lose it. Sent in order once the connection is back.
 */
import type { Draft } from './types';

export type QueuedItem = Draft & { id: string; encrypted?: boolean };

const keyFor = (sessionId: string) => `clipboard-cloud:offline-queue:${sessionId}`;

export function getQueue(sessionId: string): QueuedItem[] {
  try {
    return JSON.parse(localStorage.getItem(keyFor(sessionId)) || '[]');
  } catch {
    return [];
  }
}

export function enqueue(sessionId: string, item: QueuedItem) {
  localStorage.setItem(keyFor(sessionId), JSON.stringify([...getQueue(sessionId), item]));
}

export function dequeue(sessionId: string, id: string) {
  const rest = getQueue(sessionId).filter((i) => i.id !== id);
  if (rest.length) localStorage.setItem(keyFor(sessionId), JSON.stringify(rest));
  else localStorage.removeItem(keyFor(sessionId));
}
