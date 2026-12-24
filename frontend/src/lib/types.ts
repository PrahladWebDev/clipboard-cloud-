export type ItemType = 'text' | 'url' | 'image' | 'file';

export interface ClipboardItem {
  id: string;
  type: ItemType;
  content: string;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  encrypted?: boolean;
  /** Opens once, on one device, and is then gone. */
  burn?: boolean;
  pinned: boolean;
  deviceLabel?: string;
  description?: string;
  createdAt: number;
  editedAt?: number;
  senderId?: string;
}

export interface Device {
  memberId: string;
  label: string;
  joinedAt: number;
  online: boolean;
  isHost: boolean;
}

export interface SessionInfo {
  sessionId: string;
  expiresAt: number;
  encrypted: boolean;
  locked: boolean;
  code: string | null;
  personal: boolean;
}

export interface DiffState {
  open: boolean;
  their: string;
  your: string;
  theirBy: string | null;
  yourBy: string | null;
  compared: { by: string; at: number } | null;
}

export interface Draft {
  type: ItemType;
  content: string;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  description?: string;
  burn?: boolean;
}

export type Result = { ok: boolean; message?: string };
