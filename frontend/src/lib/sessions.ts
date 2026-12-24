/**
 * The sessions this browser belongs to. The token proves membership and the
 * key (encrypted sessions only) opens the content, so both stay on this device.
 */
export interface Membership {
  sessionId: string;
  token: string;
  memberId: string;
  encrypted: boolean;
  expiresAt: number;
  personal: boolean;
  code?: string | null;
  key?: string | null;
  openedAt?: number;
}

const STORE = 'clipboard-cloud:sessions';

function read(): Membership[] {
  if (typeof window === 'undefined') return [];
  try {
    const all: Membership[] = JSON.parse(localStorage.getItem(STORE) || '[]');
    return all.filter((s) => s.expiresAt > Date.now());
  } catch {
    return [];
  }
}

function write(all: Membership[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(all.slice(0, 20)));
  } catch {
    // storage blocked: the session works until this tab closes
  }
}

// Used as well when storage is blocked, so moving between pages still works.
const live = new Map<string, Membership>();

/** Latest first. */
export function listSessions(): Membership[] {
  return read().sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
}

export function getMembership(sessionId: string): Membership | null {
  return read().find((s) => s.sessionId === sessionId) || live.get(sessionId) || null;
}

export function saveMembership(m: Membership): Membership {
  const saved = { ...getMembership(m.sessionId), ...m, openedAt: Date.now() };
  live.set(m.sessionId, saved);
  write([saved, ...read().filter((s) => s.sessionId !== m.sessionId)]);
  return saved;
}

export function forgetSession(sessionId: string) {
  live.delete(sessionId);
  write(read().filter((s) => s.sessionId !== sessionId));
}

/** On logging out, the account's own clipboard goes with it. */
export function forgetPersonal() {
  read().filter((s) => s.personal).forEach((s) => forgetSession(s.sessionId));
}
