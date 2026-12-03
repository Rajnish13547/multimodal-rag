import { useCallback, useEffect, useRef, useState } from "react";
import { chat, listFiles, uploadFiles } from "./api.js";
import { ACCEPT, LIMITS, MAX_FILES_PER_TYPE, checkFile, kindOf } from "./limits.js";

const GITHUB_URL = "https://github.com/Rajnish13547/multimodal-rag";
const KIND_LABEL = { image: "Images", text: "Text", pdf: "PDFs", audio: "Audio", video: "Video" };
const ORDER = ["image", "text", "pdf", "audio", "video"];
const THEMES = ["system", "light", "dark"];
const THEME_LABEL = { system: "System theme", light: "Light theme", dark: "Dark theme" };

// "system" follows the OS; "light"/"dark" are saved in localStorage (best-effort).
function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const t = localStorage.getItem("theme");
      return THEMES.includes(t) ? t : "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    try {
      if (theme === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", theme);
    } catch {
      /* storage unavailable: the choice lasts for this visit only */
    }
  }, [theme]);
  const cycle = () => setTheme((t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]);
  return [theme, cycle];
}

const EXAMPLES = ["Show me cats", "A cup of coffee", "How do plants make food?", "Rocket launch"];

export default function App() {
  const [files, setFiles] = useState([]);
  const [filesError, setFilesError] = useState("");
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [notices, setNotices] = useState([]); // {type: "error"|"ok", text}
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState(null);
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [helpTab, setHelpTab] = useState(null); // null | "use" | "how"
  const [theme, cycleTheme] = useTheme();
  const uploadRef = useRef(null);
  const attachRef = useRef(null);
  const endRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      setFiles(await listFiles());
      setFilesError("");
    } catch (e) {
      setFilesError(e.message);
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    // Only once there's a conversation; on load this would scroll phones past the header.
    if (messages.length || sending) endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, sending]);

  // The free backend sleeps when idle; say so if a request takes a while.
  useEffect(() => {
    if (!sending && !uploading) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [sending, uploading]);

  const counts = files.reduce((acc, f) => ({ ...acc, [f.kind]: (acc[f.kind] || 0) + 1 }), {});

  async function handleUpload(picked) {
    if (!picked.length || uploading) return;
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
      setNotices([...next, { type: "info", text: `Uploading and indexing ${ok.length} file${ok.length > 1 ? "s" : ""}…` }]);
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

  function onPick(e) {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    handleUpload(picked);
  }

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    handleUpload(Array.from(e.dataTransfer.files || []));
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

  async function send(text, file) {
    if ((!text && !file) || sending) return;
    setMessages((m) => [...m, { role: "user", text, file: file?.name }]);
    setInput("");
    setAttachment(null);
    setSending(true);
    try {
      const res = await chat(text, file);
      setMessages((m) => [...m, { role: "assistant", byFile: !!file, ...res }]);
    } catch (err) {
      setMessages((m) => [...m, { role: "error", text: err.message }]);
    } finally {
      setSending(false);
    }
  }

  function onSend(e) {
    e.preventDefault();
    send(input.trim(), attachment);
  }

  const grouped = ORDER.map((k) => [k, files.filter((f) => f.kind === k)]).filter(([, list]) => list.length);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <div>
            <h1>Multimodal RAG</h1>
            <p className="tagline">Search your text, PDFs, images, audio and video by meaning</p>
          </div>
        </div>
        <nav className="topbar-actions">
          <button className="btn ghost" onClick={() => setHelpTab("use")}>
            <HelpIcon /> How to use
          </button>
          <button className="btn ghost hide-sm" onClick={() => setHelpTab("how")}>
            How it works
          </button>
          <button
            className="btn ghost theme-toggle"
            onClick={cycleTheme}
            title={`${THEME_LABEL[theme]}. Click to switch.`}
            aria-label={`${THEME_LABEL[theme]}. Click to switch.`}
          >
            {theme === "light" ? <SunIcon /> : theme === "dark" ? <MoonIcon /> : <MonitorIcon />}
          </button>
          <a className="btn ghost" href={GITHUB_URL} target="_blank" rel="noreferrer">
            <GitHubIcon /> <span className="hide-sm">GitHub</span>
          </a>
        </nav>
      </header>

      <div className="body">
        <aside className="sidebar">
          <div className="sidebar-head">
            <h2>Your library</h2>
            <span className="muted">
              {files.length} file{files.length === 1 ? "" : "s"}
            </span>
          </div>

          <div
            className={`dropzone ${dragging ? "dragging" : ""} ${uploading ? "busy" : ""}`}
            onClick={() => !uploading && uploadRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && uploadRef.current?.click()}
          >
            <UploadIcon />
            <strong>{uploading ? "Indexing…" : "Upload files"}</strong>
            <span className="muted">Drop here or click · TXT, PDF, PNG, JPG, WEBP, MP3, WAV, MP4</span>
          </div>
          <input ref={uploadRef} type="file" multiple accept={ACCEPT} hidden onChange={onPick} />
          <details className="limits" open>
            <summary>Limits</summary>
            <ul>
              {Object.values(LIMITS).map((l) => (
                <li key={l.label}>{l.label}</li>
              ))}
              <li>Max {MAX_FILES_PER_TYPE} files per type</li>
            </ul>
          </details>

          {notices.length > 0 && (
            <div className="notices">
              {notices.map((n, i) => (
                <p key={i} className={`notice ${n.type}`}>
                  {n.text}
                </p>
              ))}
              {uploading && slow && <p className="notice info">The server may be waking up; this can take up to a minute.</p>}
              {!uploading && (
                <button className="link" onClick={() => setNotices([])}>
                  Dismiss
                </button>
              )}
            </div>
          )}

          {filesError && <p className="notice error">{filesError}</p>}

          <div className="file-groups">
            {loadingFiles && <p className="muted">Loading library… (the server may take ~50 s to wake up)</p>}
            {!loadingFiles && grouped.length === 0 && !filesError && (
              <p className="muted">Nothing indexed yet. Upload a few files to start.</p>
            )}
            {grouped.map(([kind, list]) => (
              <section key={kind}>
                <h3>
                  {KIND_LABEL[kind]} <span className="muted">{list.length}</span>
                </h3>
                {kind === "image" ? (
                  <div className="thumb-grid">
                    {list.map((f) => (
                      <a key={f.file_id} href={f.url} target="_blank" rel="noreferrer" title={f.caption ? `${f.filename}\n\n${f.caption}` : f.filename}>
                        <img src={f.url} alt={f.filename} loading="lazy" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <ul className="file-list">
                    {list.map((f) => (
                      <li key={f.file_id}>
                        <span className={`kind-dot ${kind}`} aria-hidden="true" />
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

          <p className="sidebar-foot muted">Files are public and deleted after 7 days. Don't upload private files.</p>
        </aside>

        <main className="chat">
          <div className="messages">
            {messages.length === 0 && <Welcome onExample={(q) => send(q, null)} onHelp={() => setHelpTab("use")} />}
            {messages.map((m, i) => (
              <Message key={i} m={m} />
            ))}
            {sending && (
              <div className="msg assistant pending">
                <span className="spinner" aria-hidden="true" />
                {slow ? "Waking up the server… the first request can take up to a minute." : "Searching your library…"}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form className="composer" onSubmit={onSend}>
            {attachment && (
              <div className="chip">
                <PaperclipIcon /> {attachment.name}
                <button type="button" className="chip-x" onClick={() => setAttachment(null)} aria-label="Remove attachment">
                  ×
                </button>
              </div>
            )}
            <div className="composer-row">
              <button
                type="button"
                className="btn icon"
                onClick={() => attachRef.current?.click()}
                title="Attach a file to find similar items"
                aria-label="Attach a file"
              >
                <PaperclipIcon />
              </button>
              <input ref={attachRef} type="file" accept={ACCEPT} hidden onChange={onAttach} />
              <input
                className="text-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={attachment ? "Optional: add a question…" : "Ask a question, or attach a file to find similar items…"}
              />
              <button className="btn primary" disabled={sending || (!input.trim() && !attachment)}>
                Send
              </button>
            </div>
          </form>
        </main>
      </div>

      {helpTab && <Help tab={helpTab} setTab={setHelpTab} onClose={() => setHelpTab(null)} />}
    </div>
  );
}

function Welcome({ onExample, onHelp }) {
  return (
    <div className="welcome">
      <h2>Ask your files anything</h2>
      <p className="lead">
        Upload documents, photos, audio clips and short videos. Then search them by meaning, not file name. Ask “show me
        cats” and get the cat photo, the cat video and the paragraph about cats.
      </p>

      <ol className="steps">
        <li>
          <span className="step-n">1</span>
          <div>
            <strong>Upload</strong>
            <p>Add files from the library panel. Each one is stored and indexed for search.</p>
          </div>
        </li>
        <li>
          <span className="step-n">2</span>
          <div>
            <strong>Ask</strong>
            <p>Type a question. You get matching images, audio and video, plus an answer written from your text.</p>
          </div>
        </li>
        <li>
          <span className="step-n">3</span>
          <div>
            <strong>Search by file</strong>
            <p>Attach a photo, clip or document with the 📎 button to find similar items.</p>
          </div>
        </li>
      </ol>

      <div className="examples">
        <span className="muted">Try:</span>
        {EXAMPLES.map((q) => (
          <button key={q} className="example" onClick={() => onExample(q)}>
            {q}
          </button>
        ))}
      </div>

      <p className="muted">
        New here?{" "}
        <button className="link inline" onClick={onHelp}>
          Read how to use it
        </button>{" "}
        for tips on getting good results.
      </p>

      <p className="stack muted">Gemini embeddings · Claude answers and captions · MongoDB Atlas Vector Search · AWS S3</p>
    </div>
  );
}

function Help({ tab, setTab, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Help" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div className="tabs" role="tablist">
            {[
              ["use", "How to use"],
              ["how", "How it works"],
            ].map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={`tab ${tab === id ? "active" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="chip-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {tab === "use" ? <HowToUse /> : <HowItWorks />}
        <p className="muted">
          Source code:{" "}
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            {GITHUB_URL.replace("https://", "")}
          </a>
        </p>
      </div>
    </div>
  );
}

function HowToUse() {
  return (
    <div className="guide">
      <section>
        <h3>1. Add your files</h3>
        <p>
          Click <b>Upload files</b> in the left panel, or drag files onto it. You can add several at once. Each file takes
          a few seconds to index, then shows up under <b>Your library</b>. Check the <b>Limits</b> panel for allowed
          types and sizes; files over a limit are rejected with a message saying why.
        </p>
      </section>
      <section>
        <h3>2. Ask a question</h3>
        <p>Type in the box at the bottom and press Send. You get:</p>
        <ul>
          <li>
            <b>An answer</b> written from your text files and PDFs, with sources marked [1], [2] and page numbers.
          </li>
          <li>
            <b>Matching media</b>: images, audio players and videos related to your question.
          </li>
          <li>
            <b>A match score</b> on each result. Only items that clearly relate to your question are shown.
          </li>
        </ul>
      </section>
      <section>
        <h3>3. Find similar items</h3>
        <p>
          Click the 📎 button, pick a photo, audio clip, video or document, and press Send. You get the most similar
          items in your library. You can add a question too. The attached file is only used for this search; it isn't
          saved.
        </p>
      </section>
      <section>
        <h3>Tips for better results</h3>
        <ul>
          <li>
            Describe what's <i>in</i> the file, not its name: “a lamp that is switched on” works, “IMG_2026.jpg” doesn't.
          </li>
          <li>
            Images are captioned automatically, so you can search for details you can see in them, including text in
            the photo. Hover a thumbnail to see its caption.
          </li>
          <li>Short, specific questions work best. “Cats” or “a cup of coffee” beats a long sentence.</li>
          <li>“No matching items” means nothing in your library is close enough. Try other words, or upload more.</li>
        </ul>
      </section>
      <section>
        <h3>Good to know</h3>
        <ul>
          <li>Uploaded files are public and deleted automatically after 7 days. Don't upload anything private.</li>
          <li>The server sleeps when idle, so the first request can take up to a minute.</li>
        </ul>
      </section>
    </div>
  );
}

function HowItWorks() {
  return (
    <ol className="how">
      <li>
        <strong>Upload.</strong> The file is checked against the limits, saved to AWS S3, and turned into an embedding (a
        list of 768 numbers that captures its meaning) with Google's <code>gemini-embedding-2</code>. Text and PDFs are
        split into ~500-word chunks first; images, audio and video are embedded directly.
      </li>
      <li>
        <strong>Caption.</strong> Images are also described by Claude (<code>claude-haiku-5-5</code>), and the caption
        is embedded as text, so descriptive questions find them too.
      </li>
      <li>
        <strong>Store.</strong> Embeddings go into MongoDB Atlas with a vector search index (cosine similarity).
      </li>
      <li>
        <strong>Search.</strong> Your question, or attached file, is embedded the same way. Atlas finds the closest
        items, and a cutoff drops anything that doesn't score clearly above that item's usual level.
      </li>
      <li>
        <strong>Answer.</strong> Claude writes an answer using only the matching text and cites it as [1], [2].
        Matching media is shown alongside.
      </li>
    </ol>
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
        {m.file && (
          <div className="chip small">
            <PaperclipIcon /> {m.file}
          </div>
        )}
        {m.text && <p>{m.text}</p>}
      </div>
    );
  }
  if (m.role === "error") return <div className="msg error">{m.text}</div>;

  const empty = m.text.length === 0 && m.media.length === 0;
  return (
    <div className="msg assistant">
      {empty ? (
        <p className="muted">No matching items found. Nothing in your library is close enough to this.</p>
      ) : (
        <>
          {m.answer && m.answer !== "No matching items found." && <Answer text={m.answer} />}
          {m.media.length > 0 && (
            <div>
              <h4>{m.byFile ? "Similar items" : "Matching media"}</h4>
              <div className="media-results">
                {m.media.map((h) => (
                  <MediaHit key={h.file_id} h={h} />
                ))}
              </div>
            </div>
          )}
          {m.text.length > 0 && (
            <div className="sources">
              <h4>{m.byFile ? "Similar text" : "Sources"}</h4>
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
        </>
      )}
    </div>
  );
}

// Render Claude's plain-text answer: "- " / "* " lines become a list, **bold** is unwrapped.
function Answer({ text }) {
  const blocks = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, "$1");
    const item = line.match(/^\s*[-*•]\s+(.*)/);
    const last = blocks[blocks.length - 1];
    if (item) {
      if (last?.type === "ul") last.items.push(item[1]);
      else blocks.push({ type: "ul", items: [item[1]] });
    } else if (line.trim()) {
      blocks.push({ type: "p", text: line });
    }
  }
  return (
    <div className="answer">
      {blocks.map((b, i) =>
        b.type === "ul" ? (
          <ul key={i}>
            {b.items.map((t, j) => (
              <li key={j}>{t}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{b.text}</p>
        )
      )}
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
      {h.caption && <p className="media-caption">{h.caption}</p>}
    </figure>
  );
}

const Score = ({ s }) => (
  <span className="score" title="Similarity score">
    {(s * 100).toFixed(0)}% match
  </span>
);

const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="3" y="3" width="11" height="11" rx="3" />
    <rect x="18" y="3" width="11" height="11" rx="5.5" />
    <rect x="3" y="18" width="11" height="11" rx="5.5" />
    <rect x="18" y="18" width="11" height="11" rx="3" />
  </svg>
);

const GitHubIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

const UploadIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
  </svg>
);

const PaperclipIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.5 3.5 0 015 5l-8.6 8.6a2 2 0 01-2.8-2.8l7.9-7.9" />
  </svg>
);

const HelpIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 014.6 1.3c0 1.7-2.1 2.2-2.1 3.7M12 17.5h.01" />
  </svg>
);

const SunIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
  </svg>
);

const MoonIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />
  </svg>
);

const MonitorIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);
