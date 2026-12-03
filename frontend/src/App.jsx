import { useCallback, useEffect, useRef, useState } from "react";
import { chat, listFiles, uploadFiles } from "./api.js";
import { ACCEPT, LIMITS, checkFile, kindOf } from "./limits.js";

const KIND_LABEL = { image: "Images", text: "Text", pdf: "PDFs", audio: "Audio", video: "Video" };
const ORDER = ["image", "text", "pdf", "audio", "video"];

export default function App() {
  const [files, setFiles] = useState([]);
  const [filesError, setFilesError] = useState("");
  const [notices, setNotices] = useState([]); // {type: "error"|"ok", text}
  const [uploading, setUploading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState(null);
  const [sending, setSending] = useState(false);
  const uploadRef = useRef(null);
  const attachRef = useRef(null);
  const endRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      setFiles(await listFiles());
      setFilesError("");
    } catch (e) {
      setFilesError(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const counts = files.reduce((acc, f) => ({ ...acc, [f.kind]: (acc[f.kind] || 0) + 1 }), {});

  async function onUpload(e) {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (!picked.length) return;
    const errors = [];
    const ok = [];
    const pending = { ...counts };
    for (const f of picked) {
      const err = await checkFile(f, pending);
      if (err) errors.push(err);
      else {
        ok.push(f);
        const k = kindOf(f.name);
        pending[k] = (pending[k] || 0) + 1;
      }
    }
    const next = errors.map((text) => ({ type: "error", text }));
    if (ok.length) {
      setUploading(true);
      try {
        const results = await uploadFiles(ok);
        for (const r of results) {
          next.push(r.ok ? { type: "ok", text: `Indexed "${r.filename}".` } : { type: "error", text: r.error });
        }
        await refresh();
      } catch (err) {
        next.push({ type: "error", text: err.message });
      } finally {
        setUploading(false);
      }
    }
    setNotices(next);
  }

  async function onAttach(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const err = await checkFile(f);
    if (err) {
      setMessages((m) => [...m, { role: "error", text: err }]);
      return;
    }
    setAttachment(f);
  }

  async function onSend(e) {
    e.preventDefault();
    const text = input.trim();
    if ((!text && !attachment) || sending) return;
    const file = attachment;
    setMessages((m) => [...m, { role: "user", text, file: file?.name }]);
    setInput("");
    setAttachment(null);
    setSending(true);
    try {
      const res = await chat(text, file);
      setMessages((m) => [...m, { role: "assistant", ...res }]);
    } catch (err) {
      setMessages((m) => [...m, { role: "error", text: err.message }]);
    } finally {
      setSending(false);
    }
  }

  const grouped = ORDER.map((k) => [k, files.filter((f) => f.kind === k)]).filter(([, list]) => list.length);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-head">
          <h1>Library</h1>
          <span className="muted">{files.length} files</span>
        </div>
        <button className="btn primary" onClick={() => uploadRef.current?.click()} disabled={uploading}>
          {uploading ? "Uploading…" : "Upload files"}
        </button>
        <input ref={uploadRef} type="file" multiple accept={ACCEPT} hidden onChange={onUpload} />
        <details className="limits">
          <summary>Limits</summary>
          <ul>
            {Object.values(LIMITS).map((l) => (
              <li key={l.label}>{l.label}</li>
            ))}
            <li>Max 20 files per type · files are public and deleted after 7 days</li>
          </ul>
        </details>
        {notices.length > 0 && (
          <div className="notices">
            {notices.map((n, i) => (
              <p key={i} className={`notice ${n.type}`}>
                {n.text}
              </p>
            ))}
            <button className="link" onClick={() => setNotices([])}>
              Dismiss
            </button>
          </div>
        )}
        {filesError && <p className="notice error">{filesError}</p>}
        <div className="file-groups">
          {grouped.length === 0 && !filesError && <p className="muted">Nothing indexed yet.</p>}
          {grouped.map(([kind, list]) => (
            <section key={kind}>
              <h2>
                {KIND_LABEL[kind]} <span className="muted">{list.length}</span>
              </h2>
              {kind === "image" ? (
                <div className="thumb-grid">
                  {list.map((f) => (
                    <a key={f.file_id} href={f.url} target="_blank" rel="noreferrer" title={f.filename}>
                      <img src={f.url} alt={f.filename} loading="lazy" />
                    </a>
                  ))}
                </div>
              ) : (
                <ul className="file-list">
                  {list.map((f) => (
                    <li key={f.file_id}>
                      <a href={f.url} target="_blank" rel="noreferrer" title={f.filename}>
                        {f.filename}
                      </a>
                      <span className="muted">{fileMeta(f)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </aside>

      <main className="chat">
        <div className="messages">
          {messages.length === 0 && (
            <div className="empty">
              <h2>Ask about your files</h2>
              <p className="muted">
                Try “show me cats”, or attach an image, audio clip, video or document to find similar items.
              </p>
            </div>
          )}
          {messages.map((m, i) => (
            <Message key={i} m={m} />
          ))}
          {sending && <div className="msg assistant muted">Searching…</div>}
          <div ref={endRef} />
        </div>

        <form className="composer" onSubmit={onSend}>
          {attachment && (
            <div className="chip">
              {attachment.name}
              <button type="button" className="link" onClick={() => setAttachment(null)} aria-label="Remove attachment">
                ×
              </button>
            </div>
          )}
          <div className="composer-row">
            <button type="button" className="btn" onClick={() => attachRef.current?.click()} title="Attach a file">
              Attach
            </button>
            <input ref={attachRef} type="file" accept={ACCEPT} hidden onChange={onAttach} />
            <input
              className="text-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={attachment ? "Optional question about similar items…" : "Ask anything…"}
            />
            <button className="btn primary" disabled={sending || (!input.trim() && !attachment)}>
              Send
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}

function fileMeta(f) {
  const parts = [];
  if (f.pages) parts.push(`${f.pages} p`);
  if (f.duration) parts.push(`${Math.round(f.duration)} s`);
  parts.push(`${Math.max(1, Math.round(f.size / 1024))} KB`);
  return parts.join(" · ");
}

function Message({ m }) {
  if (m.role === "user") {
    return (
      <div className="msg user">
        {m.file && <div className="chip small">📎 {m.file}</div>}
        {m.text && <p>{m.text}</p>}
      </div>
    );
  }
  if (m.role === "error") return <div className="msg error">{m.text}</div>;

  const hasResults = m.text.length > 0 || m.media.length > 0;
  return (
    <div className="msg assistant">
      {m.answer && <p className="answer">{m.answer}</p>}
      {m.media.length > 0 && (
        <div className="media-results">
          {m.media.map((h) => (
            <MediaHit key={h.file_id} h={h} />
          ))}
        </div>
      )}
      {m.text.length > 0 && (
        <div className="sources">
          <h3>Sources</h3>
          {m.text.map((h, i) => (
            <div key={`${h.file_id}-${h.chunk_index}`} className="source">
              <div className="source-head">
                <span>
                  [{i + 1}]{" "}
                  <a href={h.url} target="_blank" rel="noreferrer">
                    {h.filename}
                  </a>
                  {h.page_start ? ` · p. ${h.page_start}${h.page_end !== h.page_start ? `–${h.page_end}` : ""}` : ""}
                </span>
                <Score s={h.score} />
              </div>
              <p className="snippet">{h.text.length > 400 ? `${h.text.slice(0, 400)}…` : h.text}</p>
            </div>
          ))}
        </div>
      )}
      {!hasResults && !m.answer && <p className="muted">No matching items found.</p>}
    </div>
  );
}

function MediaHit({ h }) {
  return (
    <figure className={`media-hit ${h.kind}`}>
      {h.kind === "image" && (
        <a href={h.url} target="_blank" rel="noreferrer">
          <img src={h.url} alt={h.filename} loading="lazy" />
        </a>
      )}
      {h.kind === "audio" && <audio controls preload="none" src={h.url} />}
      {h.kind === "video" && <video controls preload="metadata" src={h.url} />}
      <figcaption>
        <span title={h.filename}>{h.filename}</span>
        <Score s={h.score} />
      </figcaption>
    </figure>
  );
}

const Score = ({ s }) => <span className="score">{(s * 100).toFixed(0)}%</span>;
