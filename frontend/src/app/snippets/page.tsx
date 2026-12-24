'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { deleteSnippet, listSnippets, SavedSnippet, updateSnippet } from '@/lib/auth';
import { API_URL, problem } from '@/lib/api';
import { hrefOf } from '@/lib/format';
import TopBar from '@/components/TopBar';
import { useToasts } from '@/components/Toasts';

export default function SavedPage() {
  const { user, loading } = useAuth();
  const { notify, view } = useToasts();
  const [snippets, setSnippets] = useState<SavedSnippet[] | null>(null);
  const [failed, setFailed] = useState('');
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);

  useEffect(() => { if (user) listSnippets().then(setSnippets, (err) => setFailed(problem(err))); }, [user]);

  const folders = useMemo(() => Array.from(new Set((snippets || []).map((s) => s.folder).filter(Boolean))).sort(), [snippets]);
  const tags = useMemo(() => Array.from(new Set((snippets || []).flatMap((s) => s.tags))).sort(), [snippets]);

  if (loading) return <TopBar />;
  if (!user) {
    return <><TopBar /><main className="narrow"><h1>Saved items</h1><p>Log in to keep items for longer than a session lasts.</p><Link className="btn" href="/login">Log in</Link></main></>;
  }

  const words = query.trim().toLowerCase();
  const shown = (snippets || []).filter((s) =>
    (folder === null || !folders.includes(folder) || s.folder === folder) && (tag === null || !tags.includes(tag) || s.tags.includes(tag)) &&
    (!words || [s.content, s.fileName, s.description, s.folder, ...s.tags].some((t) => t?.toLowerCase().includes(words))));

  return (
    <>
      <TopBar />
      <main className="saved">
        <h1>Saved items</h1>
        {snippets && snippets.length > 0 && (
          <div className="filters">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search saved items" aria-label="Search saved items" />
            {folders.length > 0 && (
              <div className="chips" role="group" aria-label="Folders">
                <button className={folder === null ? 'on' : ''} aria-pressed={folder === null} onClick={() => setFolder(null)}>All</button>
                {folders.map((f) => <button key={f} className={folder === f ? 'on' : ''} aria-pressed={folder === f} onClick={() => setFolder(folder === f ? null : f)}>{f}</button>)}
              </div>
            )}
            {tags.length > 0 && (
              <div className="chips tags" role="group" aria-label="Tags">
                {tags.map((t) => <button key={t} className={tag === t ? 'on' : ''} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>#{t}</button>)}
              </div>
            )}
          </div>
        )}
        {failed ? <p className="error">{failed}</p>
          : !snippets ? <p className="soft">Loading</p>
          : !snippets.length ? <p className="empty">Nothing saved yet. In a session, choose Save on an item to keep it here.</p>
          : !shown.length ? <p className="empty">Nothing matches.</p>
          : (
            <ul className="slips">
              {shown.map((s) => (
                <Saved key={s._id} snippet={s} folders={folders} notify={notify}
                  onChange={(next) => setSnippets((all) => all!.map((x) => (x._id === next._id ? next : x)))}
                  onDelete={() => deleteSnippet(s._id).then(() => setSnippets((all) => all!.filter((x) => x._id !== s._id)), (err) => notify(problem(err)))} />
              ))}
            </ul>
          )}
      </main>
      {view}
    </>
  );
}

const PAPER = { text: 'canary', url: 'sky', image: 'pink', file: 'mint' };

function Saved({ snippet: s, folders, onChange, onDelete, notify }: {
  snippet: SavedSnippet;
  folders: string[];
  onChange: (s: SavedSnippet) => void;
  onDelete: () => void;
  notify: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState(false);
  const isText = s.type === 'text' || s.type === 'url';
  const link = s.fileUrl && `${API_URL}${s.fileUrl}`;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      onChange(await updateSnippet(s._id, {
        folder: String(form.get('folder')), description: String(form.get('note')),
        tags: String(form.get('tags')).split(/[,\s]+/).filter(Boolean),
      }));
      setEditing(false);
    } catch (err) { notify(problem(err)); }
  }

  return (
    <li className="slip" data-paper={PAPER[s.type]}>
      <div className="stub">
        <b>{s.folder || 'No folder'}</b>
        <time dateTime={s.createdAt}>{new Date(s.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</time>
      </div>
      <div className="slip-body">
        {s.description && <p className="note">{s.description}</p>}
        {isText ? <div className="content">{s.type === 'url' ? <a href={hrefOf(s.content)} target="_blank" rel="noopener noreferrer">{s.content}</a> : <p>{s.content}</p>}</div>
          : s.missing ? <p className="soft">{s.fileName} was saved before files were kept, and has been deleted.</p>
          : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {s.type === 'image' && <img src={link} alt={s.fileName || 'Saved picture'} loading="lazy" />}
              <p className="file-name">{s.fileName}</p>
            </>
          )}
        {s.tags.length > 0 && <p className="soft">{s.tags.map((t) => `#${t}`).join(' ')}</p>}
        {editing ? (
          <form className="organise" onSubmit={submit}>
            <label>Folder<input name="folder" defaultValue={s.folder} maxLength={40} list="folders" /></label>
            <datalist id="folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
            <label>Tags<input name="tags" defaultValue={s.tags.join(', ')} placeholder="wifi, office" /></label>
            <label>Note<input name="note" defaultValue={s.description} maxLength={300} /></label>
            <div className="slip-actions"><button className="btn small">Save changes</button><button type="button" className="btn small quiet" onClick={() => setEditing(false)}>Cancel</button></div>
          </form>
        ) : (
          <div className="slip-actions">
            {isText && <button className="btn small" onClick={() => navigator.clipboard.writeText(s.content).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => notify('Your browser blocked copying.'))}>{copied ? 'Copied' : 'Copy'}</button>}
            {link && <a className="btn small" href={`${link}&download=1&as=${encodeURIComponent(s.fileName || 'file')}`}>Download</a>}
            <button className="btn small quiet" onClick={() => setEditing(true)}>Organise</button>
            <button className={`btn small ${sure ? 'danger' : 'quiet'}`} onBlur={() => setSure(false)} onClick={() => (sure ? onDelete() : setSure(true))}>{sure ? 'Delete for good?' : 'Delete'}</button>
          </div>
        )}
      </div>
    </li>
  );
}
