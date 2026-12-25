import { useRef, useState } from 'react';
import { Paperclip, Pencil, Trash2, X } from 'lucide-react';
import type { Attachment, Comment } from '@todont/shared';
import { useData, useSession } from '../session';
import { uploadFile } from '../api';
import { Markdown } from './markdown';
import { Avatar } from './Avatar';
import { toast } from './toasts';
import { confirm } from './overlay';
import { editComment } from '../actions';

function when(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });
}

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function AttachmentView({ a }: { a: Attachment }) {
  const url = `/api/files/${a.key.split('/').map(encodeURIComponent).join('/')}`;
  // A picture this browser can't draw (HEIC, say) is listed like any other file.
  const [broken, setBroken] = useState(false);
  if (a.mime.startsWith('image/') && !broken) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="attachment-image">
        <img src={url} alt={a.name} loading="lazy" onError={() => setBroken(true)} />
      </a>
    );
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="attachment">
      <Paperclip size={14} />
      <span>{a.name}</span>
      <span className="muted">{size(a.size)}</span>
    </a>
  );
}

export function CommentList({ comments, onDelete }: { comments: Comment[]; onDelete: (id: string) => void }) {
  const d = useData();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const save = (c: Comment) => {
    if (draft.trim() && draft.trim() !== c.content) editComment(c.id, draft.trim());
    setEditing(null);
  };
  return (
    <ul className="comments">
      {comments.map((c) => (
        <li key={c.id} className="comment">
          <Avatar userId={c.userId} />
          <div className="comment-body">
            <div className="comment-head">
              <strong>{d.user(c.userId)?.name ?? 'Someone'}</strong>
              <time dateTime={new Date(c.createdAt).toISOString()}>{when(c.createdAt)}</time>
              {c.userId === d.me && editing !== c.id && (
                <>
                  <button className="icon-btn" aria-label="Edit comment" title="Edit" onClick={() => { setEditing(c.id); setDraft(c.content); }}><Pencil size={14} /></button>
                  <button
                    className="icon-btn icon-danger"
                    aria-label="Delete comment"
                    title="Delete"
                    onClick={async () => { if (await confirm({ title: 'Delete this comment?', body: 'It will be permanently deleted.', action: 'Delete comment', danger: true })) onDelete(c.id); }}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
            {editing === c.id ? (
              <div className="comment-edit">
                <textarea
                  autoFocus
                  rows={Math.min(8, Math.max(2, draft.split('\n').length))}
                  value={draft}
                  aria-label="Edit comment"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); }
                    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(c);
                  }}
                />
                <div className="row">
                  <span className="grow" />
                  <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                  <button className="btn btn-primary" disabled={!draft.trim()} onClick={() => save(c)}>Save</button>
                </div>
              </div>
            ) : (
              c.content && <Markdown text={c.content} />
            )}
            {c.attachment && <AttachmentView a={c.attachment} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CommentBox({ onSubmit }: { onSubmit: (content: string, attachment: Attachment | null) => void }) {
  const { instance } = useSession();
  const [text, setText] = useState('');
  const [file, setFile] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const send = () => {
    if (!text.trim() && !file) return;
    onSubmit(text.trim(), file);
    setText('');
    setFile(null);
  };
  const attach = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      setFile(await uploadFile(f));
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  };
  return (
    <form
      className="comment-box"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        rows={2}
        value={text}
        placeholder="Write a comment"
        aria-label="Write a comment"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      {file && (
        <div className="attachment">
          <Paperclip size={14} />
          <span>{file.name}</span>
          <button type="button" className="icon-btn" aria-label="Remove attachment" onClick={() => setFile(null)}><X size={14} /></button>
        </div>
      )}
      <div className="comment-box-foot">
        {instance?.attachments && (
          <>
            <input ref={fileRef} type="file" hidden onChange={(e) => void attach(e.target.files?.[0])} />
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => fileRef.current?.click()}>
              <Paperclip size={15} /> {busy ? 'Uploading…' : 'Attach a file'}
            </button>
          </>
        )}
        <span className="grow" />
        <button className="btn btn-primary" disabled={busy || (!text.trim() && !file)}>Comment</button>
      </div>
    </form>
  );
}
