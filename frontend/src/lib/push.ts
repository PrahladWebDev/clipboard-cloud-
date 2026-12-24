import { pushPublicKey } from './api';
import { ask } from './socket';
import type { Result } from './types';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const wanted = (sessionId: string) => `clipboard-cloud:notify:${sessionId}`;

export function notificationsOn(sessionId: string): boolean {
  try {
    return pushSupported() && Notification.permission === 'granted' && localStorage.getItem(wanted(sessionId)) === '1';
  } catch {
    return false;
  }
}

export async function turnOnNotifications(sessionId: string): Promise<Result> {
  if ((await Notification.requestPermission()) !== 'granted') {
    return { ok: false, message: 'Notifications are blocked. Allow them for this site in your browser settings.' };
  }
  try {
    const key = await pushPublicKey();
    if (!key) return { ok: false, message: 'Notifications are not available right now.' };
    const worker = await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const subscription = (await worker.pushManager.getSubscription()) ||
      (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
    const answer = await ask('push:subscribe', { subscription: subscription.toJSON() });
    if (answer.ok) localStorage.setItem(wanted(sessionId), '1');
    return answer;
  } catch {
    return { ok: false, message: 'This browser could not turn on notifications.' };
  }
}

export async function turnOffNotifications(sessionId: string): Promise<Result> {
  localStorage.removeItem(wanted(sessionId));
  return ask('push:subscribe', { subscription: null });
}
