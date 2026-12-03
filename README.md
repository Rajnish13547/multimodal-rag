# Multimodal RAG

Upload text, PDFs, images, audio and video, then search them **by meaning**. Ask a question in plain words, or attach a file, and the app returns the matching items. For text matches, Claude writes an answer that cites its sources.

| | |
|---|---|
| **Live app** | https://multimodal-rag-nu.vercel.app |
| **Backend API** | https://multimodal-rag-9wnc.onrender.com (health check: [`/api/health`](https://multimodal-rag-9wnc.onrender.com/api/health)) |
| **Source code** | https://github.com/Rajnish13547/multimodal-rag |

> The backend runs on Render's free plan and sleeps when idle, so the first request after a while can take up to a minute.

![Asking "Show me cats" returns an answer from cats.txt, plus the cat video, cat photos and cat audio](docs/screenshots/03-show-me-cats.png)

## Contents

- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [How it works](#how-it-works)
- [API reference](#api-reference)
- [Limits](#limits)
- [Project structure](#project-structure)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Sample data](#sample-data)
- [Keeping keys safe](#keeping-keys-safe)

## What it does

- **Upload any of five file types:** text, PDF, image, audio and video. Each file is stored in AWS S3, and its embedding (a list of 768 numbers that captures its meaning) is stored in MongoDB Atlas.
- **Ask in plain words.** "Show me cats" returns the paragraph about cats, the cat photos, the cat video and a spoken clip about a cat.
- **Get answers with sources.** Claude answers from the matching text and cites it as [1], [2], with PDF page numbers.
- **Search by file.** Attach a photo, clip or document to find similar items.
- **Nothing irrelevant.** A relevance cutoff hides items that don't clearly match, so an unrelated question returns nothing.
- **Image captions.** Claude describes every image at upload, so you can search for details in it, such as "a lamp that is switched on".
- **A library sidebar** lists everything indexed, loaded from the database, with images as a grid.

## Screenshots

| Home: library, limits and a short guide | Answer from a PDF, with page numbers |
|---|---|
| ![Home screen](docs/screenshots/01-home.png) | ![Answer citing renewable_energy_basics.pdf, pages 1-2](docs/screenshots/04-answer-with-sources.png) |
| **Search by image: attach a photo, get similar items** | **Over-limit files are rejected with a clear message** |
| ![Attaching cat_photo.jpg returns the cat photo, video and black-and-white version](docs/screenshots/05-search-by-image.png) | ![A 35-second video is rejected: the limit is 30 s](docs/screenshots/06-over-limit-rejected.png) |

## Architecture

![Architecture: React frontend on Vercel, FastAPI backend on Render, with Gemini, Claude, MongoDB Atlas and S3](docs/architecture.svg)

| Part | Technology | Role |
|---|---|---|
| Frontend | React 18 + Vite, hosted on **Vercel** | Library sidebar, upload, chat, search by file. Checks limits before uploading. |
| Backend | Python 3.12 + **FastAPI**, hosted on **Render** (Oregon, US) | Validates, chunks, embeds, stores, searches, and asks Claude. |
| Embeddings | **Google Gemini** `gemini-embedding-2`, 768 dimensions | Turns text chunks, images, audio and video into vectors in one shared space. |
| Answers and captions | **Anthropic Claude** `claude-haiku-5-5` | Writes answers from retrieved text; captions images at upload. |
| Vector database | **MongoDB Atlas** Vector Search (cosine) | Stores vectors and file metadata; finds nearest neighbours. Records expire after 7 days. |
| File storage | **AWS S3** | Stores the original files under `rag-demo/<name>/<random-id>.<ext>` with public URLs. |

The browser loads images, audio and video **directly from S3** using the public URLs stored in MongoDB. The backend only returns JSON.

## How it works

### 1. Upload

```mermaid
sequenceDiagram
    participant U as Browser
    participant B as FastAPI
    participant G as Gemini
    participant C as Claude
    participant S as S3
    participant M as MongoDB Atlas
    U->>U: Check type, size, duration, pages
    U->>B: POST /api/upload (files)
    B->>B: Validate again (type, magic bytes, size, PDF pages, duration)
    alt text or PDF
        B->>B: Split into ~500-word chunks, 50-word overlap
        B->>G: Embed each chunk
    else image, audio or video
        B->>G: Embed the file itself
        B->>C: Caption the image (images only)
        B->>G: Embed the caption
    end
    B->>S: put_object (with ContentType)
    B->>M: Insert one record per vector, plus file metadata
    B-->>U: Per-file result: indexed, or the reason it was rejected
```

- **Validation runs twice:** in the browser for a fast message, and on the server, which has the final say. The server checks the extension, the file's magic bytes, the size, the PDF page count (`pypdf`) and the audio/video duration (`mutagen`).
- **Text and PDFs** are split into chunks of about 500 words with 50 words of overlap. PDF chunks remember their page range, so answers can cite "p. 1–2".
- **Images, audio and video** are embedded directly from their bytes. WEBP is converted to PNG first, because Gemini embeddings accept PNG and JPEG.
- **Embedding happens before the S3 upload.** If Gemini fails, no orphan file is left in S3, which matters because the course S3 key can't delete.

### 2. Ask a question

```mermaid
sequenceDiagram
    participant U as Browser
    participant B as FastAPI
    participant G as Gemini
    participant M as MongoDB Atlas
    participant C as Claude
    U->>B: POST /api/chat (message)
    B->>G: Embed the question
    B->>M: $vectorSearch (top 40 by cosine)
    B->>B: Keep only clearly relevant hits
    B->>C: Answer using only the matching text, cite [1], [2]
    B-->>U: answer + text sources + matching media (S3 URLs)
    U->>U: Show answer, thumbnails, audio and video players
```

### 3. Search by file

Attach a file and the backend embeds it the same way as an upload (for text and PDFs, the first 3 chunks), then searches. The attached file is **not stored**. Exact copies score 100%, and near-duplicates (for example a black-and-white version of the same photo) are returned too.

### 4. Image captions

Every image is also described by Claude in one or two sentences, covering the subjects, their state (on/off, open/closed), the setting, colors and any readable text. The caption is embedded as text and stored as an extra record that points at the same image. A question can therefore match an image through its pixels *or* its caption. This helps with phone photos and specific details: "a lamp that is switched on" finds the lamp photo at 84% through its caption. Captioning is best-effort; if it fails, the image is still indexed from its pixels.

### 5. Relevance cutoff: why unrelated items don't appear

Atlas returns a cosine score between 0 and 1. A single fixed cutoff doesn't work, because items differ in how high they score against *everything*: a phone photo scored about 0.70 against unrelated questions, a stock photo about 0.76.

- **Text questions:** at upload, each item gets a **baseline**, its average score against 12 fixed, unrelated reference questions ("tax filing deadline", "football match final score", and so on). A hit is shown only if it scores at least **0.06 above its own baseline**. In testing, relevant matches scored 0.07–0.12 above baseline and unrelated ones at most about 0.05.
- **File search:** fixed cutoffs: 0.87 within the same type and between images and video, plus per-type floors (text 0.82, image 0.80, audio 0.77, video 0.80). Hits must also be within 0.06 of the best non-identical match.

All thresholds can be tuned with environment variables: `CUTOFF_LIFT`, `CUTOFF_SAME_MODALITY`, `CUTOFF_TEXT`, `CUTOFF_IMAGE`, `CUTOFF_AUDIO`, `CUTOFF_VIDEO` and `CUTOFF_MARGIN`.

### 6. Storage and retention

| Collection | One document per | Holds |
|---|---|---|
| `<MONGODB_COLLECTION>` (e.g. `items`) | embedding: a text chunk, an image, an audio clip, a video or a caption | `embedding` (768 floats), `modality`, `text`, `page_start`/`page_end`, `baseline`, file info |
| `<MONGODB_COLLECTION>_files` | uploaded file | name, type, size, S3 URL, pages, duration, caption: what the sidebar shows |

The vector search index `vector_index` is created automatically on startup:

```json
{ "fields": [
  { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
  { "type": "filter", "path": "modality" },
  { "type": "filter", "path": "kind" }
] }
```

**TTL indexes** on `created_at` delete records 7 days after upload. The S3 objects expire through the bucket's own lifecycle rule. Files are public; don't upload anything private.

## API reference

Base URL: `https://multimodal-rag-9wnc.onrender.com`. All responses are JSON. Errors return `{"detail": "<message>"}` with a 4xx/5xx status.

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/health` | Liveness check. Returns `{"ok": true}`. |
| `GET` | `/api/limits` | Per-type limits and the max files per type. |
| `GET` | `/api/files` | Everything indexed, newest first (feeds the sidebar). |
| `POST` | `/api/upload` | Upload one or more files (`multipart/form-data`, field `files`). |
| `POST` | `/api/chat` | Ask a question (`message`) and/or attach a file (`file`). |

<details>
<summary><b>Request and response examples</b></summary>

**Upload**

```bash
curl -F files=@samples/coffee.jpg -F files=@samples/over-limit/audio_70s_too_long.mp3 \
  https://multimodal-rag-9wnc.onrender.com/api/upload
```

```json
{ "results": [
  { "filename": "coffee.jpg", "ok": true, "file": {
      "file_id": "1656a0881493444cbb39eab98335b0b5", "kind": "image", "filename": "coffee.jpg",
      "url": "https://<bucket>.s3.ap-south-1.amazonaws.com/rag-demo/rajnish/c082ac60….jpg",
      "content_type": "image/jpeg", "size": 72326,
      "caption": "A small white espresso cup with a rust-brown interior rim and matching brown saucer…" } },
  { "filename": "audio_70s_too_long.mp3", "ok": false,
    "error": "'audio_70s_too_long.mp3' is 70 s long; the limit for audio is 60 s." }
] }
```

Each file gets its own result, so one bad file doesn't fail the others.

**Ask a question**

```bash
curl -F "message=How should I brew coffee?" https://multimodal-rag-9wnc.onrender.com/api/chat
```

```json
{
  "answer": "Here's a short summary from the guide: …",
  "text": [ { "filename": "coffee_brewing_guide.txt", "text": "A Practical Guide to Brewing Coffee…",
              "page_start": null, "page_end": null, "score": 0.8966, "url": "https://…" } ],
  "media": [ { "filename": "coffee_tips.mp3", "kind": "audio", "score": 0.8289, "url": "https://…" } ]
}
```

- `text`: matching text chunks (sources), up to 6. Claude's answer cites them in this order.
- `media`: matching images, audio and video, up to 12, one per file. Images include their `caption`.
- `answer`: empty when nothing textual matched, or "No matching items found." when nothing matched at all.

**Search by file**

```bash
curl -F file=@samples/cat_photo.jpg https://multimodal-rag-9wnc.onrender.com/api/chat
```

Same response shape. `message` is optional when a file is attached.

**Errors**

| Status | When |
|---|---|
| 400 | Empty request, or the attached file breaks a limit (the message says which) |
| 502 | Gemini embedding failed |
| 503 | The database is unreachable |

</details>

## Limits

Enforced in **both** the frontend and the backend, and kept under Gemini's own per-input limits (audio ≤ 180 s, video ≤ 120 s, 8,192 tokens per input).

| Type | Formats | Max size | Other |
|---|---|---|---|
| Text | `.txt` | 1 MB | UTF-8 |
| PDF | `.pdf` | 10 MB | 50 pages, must contain text |
| Image | PNG, JPG, WEBP | 5 MB | |
| Audio | MP3, WAV | 10 MB | 60 s |
| Video | MP4 | 20 MB | 30 s |

At most **20 files of each type**. Files over a limit are rejected with a message naming the limit.

## Project structure

```
backend/
  app/
    main.py         FastAPI routes: upload, chat, files, limits; search and relevance cutoff
    validation.py   type, magic bytes, size, PDF pages, audio/video duration
    chunking.py     ~500-word chunks with 50-word overlap, PDF page tracking
    embeddings.py   Gemini embeddings; per-item baselines for the relevance cutoff
    llm.py          Claude: answers from retrieved text, image captions
    db.py           MongoDB collections, vector index, TTL indexes, $vectorSearch
    storage.py      S3 upload and public URLs
    config.py       settings, limits and cutoffs (from environment variables)
  requirements.txt
  .env.example
frontend/
  src/
    App.jsx         the whole UI: library, chat, results, help dialog
    limits.js       client-side limit checks (mirrors the backend)
    api.js          fetch helpers for the API
    styles.css
docs/               architecture diagram and screenshots
samples/            sample files for every type, plus over-limit test files
```

## Run it locally

**Prerequisites:** Python 3.12, Node 18+, a free MongoDB Atlas cluster, a Gemini API key, an Anthropic API key, and S3 credentials.

**1. Backend**

```bash
cd backend
cp .env.example .env              # fill in real values; .env is git-ignored
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

On first start the backend creates the vector search index, which takes about a minute to become ready. In Atlas, allow your IP address under **Network Access**.

**2. Frontend**

```bash
cd frontend
npm install
npm run dev                       # http://localhost:5173, proxies /api to port 8000
```

**Environment variables** (`backend/.env`; `backend/.env.example` has placeholders only):

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Gemini embeddings |
| `ANTHROPIC_API_KEY` | Claude answers and captions |
| `MONGODB_URI`, `MONGODB_DB`, `MONGODB_COLLECTION` | Atlas connection, database and collection name |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION` | S3 uploads |
| `S3_USER_FOLDER` | Your name: the folder under `rag-demo/` |
| `CORS_ORIGINS` | Comma-separated frontend URLs allowed to call the API |
| `CLAUDE_MODEL` | Optional; defaults to `claude-haiku-5-5` |
| `CUTOFF_*` | Optional; relevance thresholds (see [How it works](#5-relevance-cutoff-why-unrelated-items-dont-appear)) |

For production builds, set `VITE_API_URL` in `frontend/.env` to the backend URL.

## Deploy

**Backend on Render** (Web Service)

| Setting | Value |
|---|---|
| Root directory | `backend` |
| Build command | `pip install -r requirements.txt` |
| Start command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Health check | `/api/health` |
| Region | A **US** region, e.g. Oregon. Gemini rejects some server locations ("User location is not supported"); this happened on Render Singapore. |
| Environment | The variables above, plus `PYTHON_VERSION=3.12.8` |

In MongoDB Atlas → **Network Access**, allow `0.0.0.0/0`, because free hosts have no fixed IP.

**Frontend on Vercel**

| Setting | Value |
|---|---|
| Root directory | `frontend` |
| Framework preset | Vite (build `npm run build`, output `dist`) |
| Environment | `VITE_API_URL=https://<your-backend>.onrender.com` |

Then add the Vercel URL to the backend's `CORS_ORIGINS`. `VITE_API_URL` is read at build time, so changing it requires a redeploy.

## Sample data

[`samples/`](samples/) has 17 files covering every type, plus over-limit files to test the rejections. [`samples/README.md`](samples/README.md) lists questions to try with the expected results, and a one-line command that uploads everything. Uploaded files are deleted after 7 days, so re-upload the samples when the library is empty.

## Keeping keys safe

- `.env` is in `.gitignore` and has never been committed. Only `.env.example` files, with placeholders, are in the repo.
- Keys live in the hosting dashboards (Render), never in code.
- Check before every commit with `git status`. To scan the whole history:

```bash
git log -p | grep -iE "AKIA|sk-ant-|AIza|mongodb\+srv://[^<]" || echo "clean"
```

## Author

Built by [@Rajnish13547](https://github.com/Rajnish13547). Questions and feedback are welcome through [GitHub issues](https://github.com/Rajnish13547/multimodal-rag/issues).
