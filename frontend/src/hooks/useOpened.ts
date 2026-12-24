'use client';

import { useEffect, useRef, useState } from 'react';
import { decryptText } from '@/lib/crypto';
import type { ClipboardItem } from '@/lib/types';

/** An item ready to show. `failed` means this device's key doesn't fit. */
export interface OpenedItem extends ClipboardItem {
  failed?: boolean;
}

/** Decrypts items where needed, once each. Until then they are left out. */
export function useOpened(items: ClipboardItem[], key: CryptoKey | null): OpenedItem[] {
  const cache = useRef(new Map<string, OpenedItem>());
  const usedKey = useRef(key);
  const [, redraw] = useState(0);
  if (usedKey.current !== key) { cache.current.clear(); usedKey.current = key; }

  const idOf = (i: ClipboardItem) => `${i.id}:${i.editedAt || 0}`;

  useEffect(() => {
    if (!key) return;
    let gone = false;
    const waiting = items.filter((i) => i.encrypted && !cache.current.has(idOf(i)));
    Promise.all(waiting.map(async (item) => { const done = await openItem(item, key); if (!gone) cache.current.set(idOf(item), done); }))
      .then(() => { if (waiting.length && !gone) redraw((n) => n + 1); });
    return () => { gone = true; };
  }, [items, key]);

  return items.flatMap((item) => {
    if (!item.encrypted) return [item];
    const done = cache.current.get(idOf(item));
    return done ? [{ ...done, pinned: item.pinned }] : [];
  });
}

export async function openItem(item: ClipboardItem, key: CryptoKey): Promise<OpenedItem> {
  const isText = item.type === 'text' || item.type === 'url';
  try {
    const [content, description, fileName] = await Promise.all([
      isText && item.content ? decryptText(key, item.content) : Promise.resolve(item.content),
      item.description ? decryptText(key, item.description) : Promise.resolve(undefined),
      // Older versions left file names unencrypted.
      item.fileName ? decryptText(key, item.fileName).catch(() => item.fileName) : Promise.resolve(undefined),
    ]);
    return { ...item, content, description, fileName };
  } catch {
    return { ...item, content: '', description: undefined, failed: true };
  }
}
