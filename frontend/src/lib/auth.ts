import axios from 'axios';
import { API_URL } from './api';
import { deviceLabel } from './device';
import type { ItemType } from './types';
import type { Membership } from './sessions';

const api = axios.create({ baseURL: `${API_URL}/api` });
const TOKEN_KEY = 'clipboard-cloud:token';

export interface AuthUser {
  id: string;
  email: string;
  displayName?: string;
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* nothing stored */ }
}

const headers = () => ({ Authorization: `Bearer ${getToken()}` });

async function enter(path: string, body: object): Promise<AuthUser> {
  const { data } = await api.post(path, body);
  localStorage.setItem(TOKEN_KEY, data.accessToken);
  return data.user;
}

export const register = (email: string, password: string) => enter('/auth/register', { email, password });
export const login = (email: string, password: string) => enter('/auth/login', { email, password });

export async function canResetPassword(): Promise<boolean> {
  return (await api.get('/auth/config')).data.passwordReset;
}
export async function forgotPassword(email: string) {
  await api.post('/auth/forgot', { email });
}
export async function resetPassword(token: string, password: string) {
  await api.post('/auth/reset', { token, password });
}

// Only a 401 means the login has ended. Anything else, such as a server that
// is just restarting, is tried again rather than logging the person out.
const RETRY_DELAYS_MS = [500, 1500, 3000];

export async function fetchMe(): Promise<AuthUser | null> {
  if (!getToken()) return null;
  for (let attempt = 0; ; attempt++) {
    try {
      return (await api.get('/auth/me', { headers: headers(), timeout: 8000 })).data;
    } catch (err: any) {
      if (err?.response?.status === 401) {
        clearToken();
        return null;
      }
      if (attempt >= RETRY_DELAYS_MS.length) return null;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** This account's own clipboard, the same on every device signed in to it. */
export async function openMyDevices(): Promise<Membership> {
  return (await api.post('/account/devices', { deviceLabel: deviceLabel() }, { headers: headers() })).data;
}

export interface SavedSnippet {
  _id: string;
  type: ItemType;
  content: string;
  fileName?: string;
  /** Works for a few hours; reloading the list gives a new one. */
  fileUrl?: string;
  missing?: boolean;
  mimeType?: string;
  description?: string;
  folder: string;
  tags: string[];
  createdAt: string;
}

export async function saveSnippet(item: {
  type: ItemType;
  content: string;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  description?: string;
  sessionId?: string;
  memberToken?: string;
}): Promise<SavedSnippet> {
  return (await api.post('/account/snippets', item, { headers: headers() })).data;
}
export async function listSnippets(): Promise<SavedSnippet[]> {
  return (await api.get('/account/snippets', { headers: headers() })).data;
}
export async function updateSnippet(id: string, change: { folder?: string; tags?: string[]; description?: string }): Promise<SavedSnippet> {
  return (await api.patch(`/account/snippets/${id}`, change, { headers: headers() })).data;
}
export async function deleteSnippet(id: string) {
  await api.delete(`/account/snippets/${id}`, { headers: headers() });
}
