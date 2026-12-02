'use client';

import { useRef, useState } from 'react';
import { uploadFile, MAX_FILE_MB } from '@/lib/api';
import { encryptBlob } from '@/lib/crypto';

// Keep this at or below the backend upload rate limit (UPLOAD_RATE_LIMIT, default 30/min).
const MAX_FILES_PER_BATCH = 10;

type SendResult = { ok: boolean; message?: string } | void;

export default function FileDrop({
  sessionId,
  encryptionKey,
  onUploaded,
}: {
  sessionId: string;
  encryptionKey: CryptoKey | null;
  onUploaded: (result: {
    type: 'image' | 'file';
    fileName: string;
    fileUrl: string;
    mimeType: string;
    encrypted: boolean;
    /** 0-based position of this file within the current batch. */
    index: number;
    /** Total files in the current batch. */
    total: number;
  }) => SendResult | Promise<SendResult>;
}) {
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [batch, setBatch] = useState<{ current: number; total: number } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);

  function showStatus(ok: boolean, text: string) {
    setStatus({ ok, text });
    setTimeout(() => setStatus(null), ok ? 4000 : 8000);
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    if (busyRef.current) {
      showStatus(false, 'Upload in progress — wait for it to finish.');
      return;
    }

    let files = Array.from(fileList);
    let skippedNote = '';
    if (files.length > MAX_FILES_PER_BATCH) {
      skippedNote = ` (only first ${MAX_FILES_PER_BATCH} taken)`;
      files = files.slice(0, MAX_FILES_PER_BATCH);
    }

    busyRef.current = true;
    const sent: string[] = [];
    const failed: string[] = [];
    let stopReason = '';

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setBatch({ current: i + 1, total: files.length });
        setProgress(0);

        if (file.size > MAX_FILE_MB * 1024 * 1024) {
          failed.push(`${file.name} (over ${MAX_FILE_MB} MB)`);
          continue;
        }

        try {
          const isImage = file.type.startsWith('image/');
          let toUpload: File | Blob = file;
          if (encryptionKey) {
            toUpload = await encryptBlob(encryptionKey, file);
          }
          const result = await uploadFile(toUpload, sessionId, setProgress);
          const outcome = await onUploaded({
            type: isImage ? 'image' : 'file',
            fileName: file.name,
            fileUrl: result.fileUrl,
            mimeType: file.type,
            encrypted: !!encryptionKey,
            index: i,
            total: files.length,
          });
          if (outcome && outcome.ok === false) {
            failed.push(`${file.name} (${outcome.message || 'failed to send'})`);
          } else {
            sent.push(file.name);
          }
        } catch (err: any) {
          const code = err?.response?.status;
          if (code === 429) {
            // Rate limited — no point hammering the server with the rest.
            failed.push(file.name);
            stopReason = 'Too many uploads — wait a minute and try again.';
            for (let j = i + 1; j < files.length; j++) failed.push(files[j].name);
            break;
          } else if (code === 413) {
            failed.push(`${file.name} (over ${MAX_FILE_MB} MB)`);
          } else {
            failed.push(`${file.name} (${err?.response?.data?.message || 'upload failed'})`);
          }
        }
      }
    } finally {
      busyRef.current = false;
      setProgress(null);
      setBatch(null);
      // allow picking the same file(s) again
      if (inputRef.current) inputRef.current.value = '';
    }

    if (failed.length === 0) {
      showStatus(
        true,
        sent.length === 1
          ? `${sent[0]} sent ✓`
          : `${sent.length} files sent ✓${skippedNote}`,
      );
    } else if (sent.length === 0) {
      showStatus(false, stopReason || `Failed: ${failed.join(', ')}`);
    } else {
      showStatus(
        false,
        `${sent.length} sent, ${failed.length} failed: ${failed.join(', ')}${
          stopReason ? ` — ${stopReason}` : ''
        }`,
      );
    }
  }

  return (
    <div
      className="card"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        handleFiles(e.dataTransfer.files);
      }}
      onClick={() => inputRef.current?.click()}
      style={{
        cursor: 'pointer',
        textAlign: 'center',
        borderStyle: 'dashed',
        borderColor: dragOver ? 'var(--accent)' : 'var(--border)',
        background: dragOver ? 'var(--drag-bg)' : 'var(--panel)',
      }}
    >
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
      <div style={{ fontSize: 28 }}>📂</div>
      <p style={{ margin: '6px 0 0', color: 'var(--text-dim)', fontSize: 14 }}>
        {progress !== null
          ? batch && batch.total > 1
            ? `Uploading file ${batch.current} of ${batch.total}… ${progress}%`
            : `Uploading… ${progress}%`
          : `Drag & drop files or images here, or click to browse${encryptionKey ? ' (encrypted)' : ''}`}
      </p>
      <p style={{ margin: '4px 0 0', color: 'var(--text-dim)', fontSize: 12, opacity: 0.8 }}>
        Up to {MAX_FILES_PER_BATCH} files at once · max {MAX_FILE_MB} MB each · files are deleted after 24 hours
      </p>
      {status && (
        <p
          style={{
            margin: '6px 0 0',
            fontSize: 13,
            fontWeight: 600,
            color: status.ok ? 'var(--accent-2)' : 'var(--danger)',
          }}
        >
          {status.ok ? '✅' : '⚠️'} {status.text}
        </p>
      )}
    </div>
  );
}