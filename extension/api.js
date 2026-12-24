// Shared by the popup and the right-click menu.
const SITE = 'https://clipboard.prahladsingh.in';

async function server() {
  const { api } = await chrome.storage.local.get('api');
  if (api) return api;
  const config = await (await fetch(`${SITE}/config.json`)).json();
  await chrome.storage.local.set({ api: config.api });
  return config.api;
}

async function call(path, body, session) {
  const headers = { 'Content-Type': 'application/json' };
  if (session) { headers['x-session-id'] = session.sessionId; headers['x-member-token'] = session.token; }
  let response;
  try {
    response = await fetch(`${await server()}/api${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the server. Check your connection.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (session && (response.status === 401 || response.status === 404)) {
    await disconnect();
    throw new Error('That session has ended. Connect again with a new code.');
  }
  if (response.status === 429) throw new Error('Too many tries. Wait a minute.');
  throw new Error([].concat(data.message || 'Something went wrong.')[0]);
}

export const site = SITE;

export async function connection() {
  const { session } = await chrome.storage.local.get('session');
  return session && session.expiresAt > Date.now() ? session : null;
}

export async function connect(code) {
  const session = await call('/pairing/join', { code, deviceLabel: 'Browser extension' });
  await chrome.storage.local.set({ session });
  return session;
}

export async function disconnect() {
  await chrome.storage.local.remove('session');
}

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function setKey(text) {
  const key = text.trim();
  let size = 0;
  try { size = bytes(key).length; } catch { /* not base64 */ }
  if (size !== 32) throw new Error('That is not a session key. Copy it again.');
  await chrome.storage.local.set({ session: { ...(await connection()), key } });
}

/** The same format as the website: 12 random bytes, then the encrypted text. */
async function encrypt(b64Key, text) {
  const key = await crypto.subtle.importKey('raw', bytes(b64Key), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  let binary = '';
  for (const part of [iv, data]) for (const byte of part) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function send(text) {
  const session = await connection();
  if (!session) throw new Error('Connect with your session\'s code first.');
  if (session.encrypted && !session.key) throw new Error('This session needs its key. Open the extension to enter it.');
  const content = text.trim();
  if (!content) throw new Error('There is nothing to send.');
  if (content.length > 500000) throw new Error('That text is too long.');
  const type = /^https?:\/\/\S+$/i.test(content) ? 'url' : 'text';
  await call('/clipboard/items', session.encrypted ? { type, content: await encrypt(session.key, content), encrypted: true } : { type, content }, session);
}
