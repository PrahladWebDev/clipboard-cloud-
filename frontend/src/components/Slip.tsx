'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { fileLink } from '@/lib/api';
import { decryptBlob } from '@/lib/crypto';
import { hrefOf, kindOf, looksLikeCode, timeAgo } from '@/lib/format';
import type { Membership } from '@/lib/sessions';
import type { OpenedItem } from '@/hooks/useOpened';
import type { Result } from '@/lib/types';
import { save } from '@/hooks/useTransfers';

// Colouring code needs a large library, so it loads only when there is code.
const Code = dynamic(() => import('./Code'), { ssr: false, loading: () => null });

const FILE_TTL_MS = 24 * 3_600_000; // the server deletes shared files after a day
const isLong = (text: string) => text.length > 600 || text.split('\n').length > 10;

/** One item: a coloured stub in its sender's paper colour, and what was sent. */
export default function Slip({ item, membership, encryptionKey, isMine, paper, mayChange, canSave, onPin, onDelete, onEdit, onReveal, onSave, notify }: {
  item: OpenedItem;
  membership: Membership;
  encryptionKey: CryptoKey | null;
  isMine: boolean;
  /** The sender's paper colour. */
  paper: string;
  /** The sender and the host may edit and delete. */
  mayChange: boolean;
  canSave: boolean;
  onPin: (pinned: boolean) => void;
  onDelete: () => void;
  onEdit: (type: 'text' | 'url', content: string) => Promise<Result>;
  onReveal: () => Promise<OpenedItem | null>;
  onSave: () => Promise<Result>;
  notify: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [flash, setFlash] = useState('');
  const [picture, setPicture] = useState<string | null>(null);

  const isText = item.type === 'text' || item.type === 'url';
  const expired = !isText && Date.now() - item.createdAt > FILE_TTL_MS;
  const readable = !item.failed && !expired;

  // An encrypted picture is fetched and opened here; others load by address.
  const showPicture = item.type === 'image' && readable && item.fileUrl;
  useEffect(() => {
    if (!showPicture) return;
    if (!item.encrypted) { setPicture(fileLink(membership, item.fileUrl!)); return; }
    let address = '';
    let gone = false;
    fetchFile().then((blob) => { if (!gone) { address = URL.createObjectURL(blob); setPicture(address); } }).catch(() => undefined);
    return () => { gone = true; if (address) URL.revokeObjectURL(address); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, showPicture, encryptionKey]);

  async function fetchFile(): Promise<Blob> {
    const response = await fetch(fileLink(membership, item.fileUrl!));
    if (!response.ok) throw new Error('This file is no longer available.');
    const blob = await response.blob();
    return item.encrypted && encryptionKey ? decryptBlob(encryptionKey, blob, item.mimeType || '') : blob;
  }

  function blink(text: string) {
    setFlash(text);
    setTimeout(() => setFlash(''), 1600);
  }

  async function copy() {
    try {
      if (isText) await navigator.clipboard.writeText(item.content);
      // Browsers only take PNG pictures on the clipboard. Safari wants the promise itself.
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': fetchFile().then(asPng) })]);
      blink('copy');
    } catch {
      notify(isText ? 'Your browser blocked copying. Select the text and copy it yourself.' : 'This picture could not be copied. Download it instead.');
    }
  }

  async function download() {
    if (!item.encrypted) { window.location.assign(fileLink(membership, item.fileUrl!, true)); return; }
    try { save(await fetchFile(), item.fileName || 'file'); } catch (err) { notify((err as Error).message); }
  }

  async function finishEdit() {
    const content = draft?.trim();
    if (!content) return;
    if (content !== item.content) {
      const result = await onEdit(kindOf(content), content);
      if (!result.ok) { notify(result.message!); return; }
    }
    setDraft(null);
  }

  const long = isText && isLong(item.content);
  return (
    <li className="slip" data-paper={paper}>
      <div className="stub">
        <b>{isMine ? 'This device' : item.deviceLabel || 'Device'}</b>
        <time dateTime={new Date(item.createdAt).toISOString()}>{timeAgo(item.createdAt)}{item.editedAt ? ', edited' : ''}</time>
      </div>
      <div className="slip-body">
        {item.description && <p className="note">{item.description}</p>}
        {item.failed ? <p className="soft">This device&rsquo;s key can&rsquo;t open this item.</p>
          : item.burn ? <OneTime isMine={isMine} onReveal={onReveal} />
          : expired ? <p className="soft">{item.fileName || 'This file'} was deleted. Shared files last 24 hours.</p>
          : draft !== null ? (
            <textarea className="edit" value={draft} autoFocus rows={Math.min(12, draft.split('\n').length + 1)} aria-label="Edit text"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) finishEdit(); }} />
          ) : isText ? (
            <>
              <div className={`content${long && !open ? ' folded' : ''}`}>
                {item.type === 'url' ? <a href={hrefOf(item.content)} target="_blank" rel="noopener noreferrer">{item.content}</a>
                  : looksLikeCode(item.content) ? <Code text={item.content} />
                  : <p>{item.content}</p>}
              </div>
              {long && <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Show less' : 'Show all'}</button>}
            </>
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {picture && <img src={picture} alt={item.fileName || 'Shared picture'} />}
              <p className="file-name">{item.fileName || 'File'}</p>
            </>
          )}
        <div className="slip-actions">
          {draft !== null ? (
            <>
              <button className="btn small" onClick={finishEdit}>Save changes</button>
              <button className="btn small quiet" onClick={() => setDraft(null)}>Cancel</button>
            </>
          ) : (
            <>
              {readable && !item.burn && (isText || item.type === 'image') && <button className="btn small" onClick={copy}>{flash === 'copy' ? 'Copied' : 'Copy'}</button>}
              {readable && !isText && <button className={`btn small${item.type === 'image' ? ' quiet' : ''}`} onClick={download}>Download</button>}
              {readable && isText && !item.burn && mayChange && <button className="btn small quiet" onClick={() => setDraft(item.content)}>Edit</button>}
              {readable && !item.burn && canSave && (
                <button className="btn small quiet" onClick={async () => { const r = await onSave(); if (r.ok) blink('save'); else notify(r.message!); }}>{flash === 'save' ? 'Saved' : 'Save'}</button>
              )}
              {mayChange && <button className="btn small quiet" onClick={onDelete}>Delete</button>}
              {!item.burn && (
                <button className={`pin${item.pinned ? ' on' : ''}`} onClick={() => onPin(!item.pinned)} aria-pressed={item.pinned} aria-label={item.pinned ? 'Unpin' : 'Pin'} title={item.pinned ? 'Pinned. Kept when you clear the list.' : 'Pin'}>
                  <Pin size={17} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function OneTime({ isMine, onReveal }: { isMine: boolean; onReveal: () => Promise<OpenedItem | null> }) {
  const [busy, setBusy] = useState(false);
  if (isMine) return <p className="soft">One-time item. It disappears as soon as another device opens it.</p>;
  return (
    <div className="one-time">
      <p>One-time item. Once you open it, it is gone for everyone.</p>
      <button className="btn small" disabled={busy} onClick={async () => { setBusy(true); await onReveal(); setBusy(false); }}>Open it now</button>
    </div>
  );
}

/** Shows an opened one-time item until it is closed. Nothing is stored. */
export function Revealed({ item, onClose }: { item: OpenedItem; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal?.(); }, []);
  return (
    <dialog ref={dialog} className="sheet reveal" onClose={onClose} aria-label="One-time item">
      <p className="soft">From {item.deviceLabel}. This is the only time it can be read, so copy it now.</p>
      <p className="content">{item.failed ? 'This device\'s key could not open it.' : item.content}</p>
      <div className="actions">
        <button className="btn" onClick={() => navigator.clipboard.writeText(item.content).then(() => setCopied(true)).catch(() => undefined)}>{copied ? 'Copied' : 'Copy'}</button>
        <button className="btn quiet" onClick={() => dialog.current?.close()}>Close for good</button>
      </div>
    </dialog>
  );
}

async function asPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const picture = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  return new Promise((ok, no) => canvas.toBlob((png) => (png ? ok(png) : no(new Error())), 'image/png'));
}
