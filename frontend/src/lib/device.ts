const DEVICE_ID_KEY = 'clipboard-cloud:deviceId';
const NAME_KEY = 'clipboard-cloud:deviceName';

/** A stable id for this browser, used to list it once among nearby devices. */
export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = randomId();
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}

export function randomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const ANIMALS = ['Panda', 'Fox', 'Tiger', 'Eagle', 'Otter', 'Wolf', 'Koala', 'Falcon', 'Lion', 'Dolphin', 'Hawk', 'Bear', 'Lynx', 'Cobra', 'Owl', 'Zebra'];

function system(): string {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'Android';
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua)) return 'iPad';
  if (/mac/i.test(ua)) return 'Mac';
  if (/win/i.test(ua)) return 'Windows';
  if (/linux/i.test(ua)) return 'Linux';
  return 'Device';
}

/** What other devices call this one: the name its owner gave, or e.g. "Windows Panda 42". */
export function deviceLabel(): string {
  if (typeof window === 'undefined') return 'Device';
  try {
    const own = localStorage.getItem(NAME_KEY);
    if (own) return own;
  } catch { /* use the made-up name */ }
  const id = getOrCreateDeviceId();
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${system()} ${ANIMALS[(h >>> 4) % 16]} ${(h % 90) + 10}`;
}

export function setDeviceLabel(name: string) {
  try {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (clean) localStorage.setItem(NAME_KEY, clean);
    else localStorage.removeItem(NAME_KEY);
  } catch { /* the name lasts for this session only */ }
}

const PAPERS = ['canary', 'pink', 'mint', 'sky', 'peach'] as const;

/**
 * The paper colour a device writes on, the same on every screen. Colours go by
 * the order of joining, so the first five devices always differ.
 */
export function paperOf(memberId: string | undefined, devices: { memberId: string }[]): string {
  if (!memberId) return 'canary';
  const place = devices.findIndex((d) => d.memberId === memberId);
  if (place >= 0) return PAPERS[place % PAPERS.length];
  let h = 0;
  for (let i = 0; i < memberId.length; i++) h = (h * 33 + memberId.charCodeAt(i)) >>> 0;
  return PAPERS[h % PAPERS.length];
}
