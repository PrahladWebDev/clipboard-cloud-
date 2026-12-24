'use client';

import { useEffect, useRef, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { MAX_FILE_MB, MAX_TEXT, problem, uploadFile } from '@/lib/api';
import { encryptBlob } from '@/lib/crypto';
import { kindOf } from '@/lib/format';
import type { Membership } from '@/lib/sessions';
import type { Draft, Result } from '@/lib/types';

const MAX_FILES = 10; // the server takes 30 uploads a minute

/** The top sheet: text, links, pasted images and files all go in here. */
export default function Composer({ membership, encryptionKey, onSend, onLargeFile, disabled }: {
  membership: Membership;
  encryptionKey: CryptoKey | null;
  onSend: (draft: Draft) => Promise<Result>;
  /** Files too big for the server go straight to the other devices. */
  onLargeFile: (file: File) => Promise<Result>;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [burn, setBurn] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const working = useRef(false);

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), status.ok ? 2500 : 9000);
    return () => clearTimeout(timer);
  }, [status]);

  function sent(what: string) {
    setNote('');
    setShowNote(false);
    setBurn(false);
    setStatus({ ok: true, text: what });
  }

  async function sendText() {
    const content = text.trim();
    if (!content || working.current) return;
    if (content.length > MAX_TEXT) { setStatus({ ok: false, text: 'That text is too long. Send it as a file instead.' }); return; }
    working.current = true;
    setBusy('Sending');
    const result = await onSend({ type: kindOf(content), content, description: note.trim() || undefined, burn: burn || undefined });
    working.current = false;
    setBusy(null);
    if (result.ok) { setText(''); sent('Sent'); } else setStatus({ ok: false, text: result.message || 'That could not be sent. Try again.' });
  }

  async function sendFiles(list: File[]) {
    if (!list.length || working.current) return;
    working.current = true;
    const files = list.slice(0, MAX_FILES);
    const problems: string[] = [];
    let done = 0;
    for (const [i, file] of files.entries()) {
      const which = files.length > 1 ? `${i + 1} of ${files.length}` : file.name;
      setBusy(`Uploading ${which}`);
      try {
        if (file.size > MAX_FILE_MB * 1024 * 1024) {
          const offered = await onLargeFile(file);
          if (!offered.ok) problems.push(offered.message || `${file.name} could not be sent.`);
          else done++;
          continue;
        }
        const body = encryptionKey ? await encryptBlob(encryptionKey, file) : file;
        const name = file.name || 'image.png';
        // An encrypted file's real name stays inside the encrypted part.
        const { fileUrl } = await uploadFile(membership, body, encryptionKey ? 'encrypted.bin' : name, (pct) => setBusy(`Uploading ${which}, ${pct}%`));
        const result = await onSend({
          type: file.type.startsWith('image/') && file.type !== 'image/svg+xml' ? 'image' : 'file',
          content: '', fileName: name, fileUrl, mimeType: file.type,
          description: i === 0 ? note.trim() || undefined : undefined,
        });
        if (result.ok) done++; else problems.push(`${name}: ${result.message}`);
      } catch (err) {
        problems.push(`${file.name}: ${problem(err, 'the upload failed.')}`);
      }
    }
    if (list.length > MAX_FILES) problems.push(`Only the first ${MAX_FILES} files were taken.`);
    working.current = false;
    setBusy(null);
    if (picker.current) picker.current.value = '';
    if (done && !problems.length) sent(done > 1 ? `${done} files sent` : 'Sent');
    else setStatus({ ok: false, text: problems.join(' ') });
  }

  return (
    <section
      className={`sheet composer${dragging ? ' dragging' : ''}`}
      aria-label="New item"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); sendFiles(Array.from(e.dataTransfer.files)); }}
    >
      <textarea
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendText(); } }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length && !e.clipboardData.getData('text')) { e.preventDefault(); sendFiles(files); }
        }}
        placeholder={dragging ? 'Drop to send' : 'Type or paste text, a link or an image'}
        aria-label="Text to send"
        rows={4}
      />
      {showNote && (
        <input className="note-input" value={note} maxLength={300} autoFocus onChange={(e) => setNote(e.target.value)} placeholder="Note, e.g. Wifi password for the office" aria-label="Note" />
      )}
      <div className="composer-bar">
        <input ref={picker} type="file" multiple hidden onChange={(e) => sendFiles(Array.from(e.target.files || []))} />
        <button type="button" className="btn quiet" disabled={disabled || Boolean(busy)} onClick={() => picker.current?.click()}><Paperclip size={17} /> Files</button>
        <button type="button" className={`toggle${showNote ? ' on' : ''}`} aria-pressed={showNote} onClick={() => { setShowNote(!showNote); setNote(''); }}>Note</button>
        <button type="button" className={`toggle${burn ? ' on' : ''}`} aria-pressed={burn} onClick={() => setBurn(!burn)} title="Opens once, on one device, then it is gone">One-time</button>
        <button type="button" className="btn send" disabled={disabled || Boolean(busy) || !text.trim()} onClick={sendText}>Send</button>
      </div>
      {(busy || status) && <p className={`status${!busy && status && !status.ok ? ' error' : ''}`} role="status">{busy || status?.text}</p>}
      {burn && !busy && !status && <p className="status">Opens once, on one device, then it is gone. For text and links.</p>}
    </section>
  );
}
