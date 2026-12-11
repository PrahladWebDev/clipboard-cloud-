const DEVICE_ID_KEY = 'clipboard-cloud:deviceId';

// A stable id for this browser, persisted in localStorage so it survives
// page refreshes and reconnects (unlike the socket id, which changes every
// time the connection drops). The backend uses this to recognize "this is
// the same device that created the session" independent of the socket
// lifecycle, e.g. to keep host status across a refresh.
export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    // localStorage unavailable (private mode, disabled, etc.) — fall back
    // to a per-load id; host persistence just won't survive a refresh here.
    return `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

const ADJ = ['Swift', 'Calm', 'Brave', 'Bright', 'Cosmic', 'Lucky', 'Mighty', 'Silent', 'Sunny', 'Wild', 'Cool', 'Happy', 'Quick', 'Royal', 'Neon', 'Misty'];
const ANI = ['Panda', 'Fox', 'Tiger', 'Eagle', 'Otter', 'Wolf', 'Koala', 'Falcon', 'Lion', 'Dolphin', 'Hawk', 'Bear', 'Lynx', 'Cobra', 'Owl', 'Zebra'];

// A friendly, stable name for this browser (same deviceId -> same name),
// e.g. "Swift Panda 42", so people can tell devices apart.
export function getDeviceName(): string {
  const id = getOrCreateDeviceId();
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${ADJ[h % 16]} ${ANI[(h >>> 4) % 16]} ${h % 90 + 10}`;
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Device';
  const ua = navigator.userAgent;
  let os = 'Device';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/mac/i.test(ua)) os = 'Mac';
  else if (/win/i.test(ua)) os = 'Windows';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua)) browser = 'Opera';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return `${getDeviceName()} · ${browser ? `${os} · ${browser}` : os}`;
}
