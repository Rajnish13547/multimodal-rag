# Multimodal RAG

Upload text, PDFs, images, audio and video, then chat with them. Ask a question, or attach a file, and the app returns the matching or similar items. Claude writes an answer from the matching text.

**Deployed URL:** https://multimodal-rag-nu.vercel.app (backend: https://multimodal-rag-9wnc.onrender.com — the free Render instance sleeps when idle, so the first request can take ~50 s)

## Stack

| Part | Choice |
|---|---|
| Frontend | React (Vite) |
| Backend | Python, FastAPI |
| Embeddings | Gemini `gemini-embedding-2`, 768 dimensions |
| Chat answers and image captions | Anthropic Claude (`claude-haiku-5-5`) |
| Vector database | MongoDB Atlas Vector Search (768 dims, cosine) |
| File storage | AWS S3 (public objects under `rag-demo/<name>/`) |

## How it works

**Upload** (`POST /api/upload`)
1. The file is validated: type, size, magic bytes, PDF page count, and audio/video duration.
2. Text and PDFs are split into chunks of about 500 words with 50 words of overlap. Each chunk is embedded as `title: <file> | text: <chunk>`. Images, audio and video are embedded directly from their bytes. WEBP is converted to PNG first, because Gemini embeddings take PNG and JPEG.
3. The file goes to S3 as `rag-demo/<name>/<random-id>.<ext>`, with its `ContentType` set and no ACL.
4. One record per embedding goes into MongoDB. File metadata goes into a separate `<collection>_files` collection, which the sidebar reads.

**Image captions.** Each image is also described by Claude (`claude-haiku-5-5`) in one or two sentences, covering subjects, their state (on/off), setting, colors and readable text. The caption is embedded as text and stored as an extra record pointing at the same image, so descriptive questions like "a lamp that is switched on" match even when the pixel embedding scores low. Images are downscaled to 1024 px before captioning. Captioning is best-effort: if it fails, the image is still indexed. Images uploaded before captioning existed are captioned when the server starts.

The file is embedded before it is uploaded. That way a Gemini failure never leaves an orphan object in S3, which matters because the S3 key can't delete.

**Chat** (`POST /api/chat`)
- **By text:** the question is embedded as `task: search result | query: …` and searched with `$vectorSearch`. Claude answers from the matching text chunks and cites them as [1], [2]. Images, audio and video that match are shown as thumbnails and players.
- **By file:** the attached file is embedded the same way as an upload (the first 3 chunks for text and PDFs) and searched. The attached file is not stored.

**Score cutoff.** Atlas returns a cosine score of `(1 + cos) / 2`. Items differ in how high they score against *everything*: one phone photo scored about 0.70 against unrelated questions, a stock photo about 0.76. So one fixed cutoff either hides real matches or lets unrelated items through.
- **Text questions:** at upload, each item gets a *baseline*, its average score against 12 fixed, unrelated reference questions. A hit is shown only if it scores at least **0.06 above its own baseline** (`CUTOFF_LIFT`). In testing, relevant matches scored 0.07–0.12 above baseline and unrelated ones at most about 0.05.
- **File search (attachments):** fixed cutoffs of 0.87 within the same modality and between images and video, plus per-modality floors (text 0.82, image 0.80, audio 0.77, video 0.80). A hit must also be within 0.06 of the best non-identical hit of its modality, so an exact copy of the attachment doesn't crowd out near-duplicates such as a black-and-white version.

You can tune them with `CUTOFF_LIFT`, `CUTOFF_SAME_MODALITY`, `CUTOFF_TEXT`, `CUTOFF_IMAGE`, `CUTOFF_AUDIO`, `CUTOFF_VIDEO` and `CUTOFF_MARGIN`.

**Retention.** MongoDB TTL indexes delete records 7 days after upload. The S3 objects should expire through the bucket's lifecycle rule, since the course key can't delete.

## Limits (enforced in the frontend and the backend)

| Type | Formats | Max |
|---|---|---|
| Text | .txt | 1 MB |
| PDF | .pdf | 10 MB, 50 pages |
| Image | PNG, JPG, WEBP | 5 MB |
| Audio | MP3, WAV | 10 MB, 60 s |
| Video | MP4 | 20 MB, 30 s |

You can store at most 20 files of each type. These limits are under Gemini's per-input limits (audio ≤ 180 s, video ≤ 120 s, 8,192 tokens per input). Files over a limit are rejected with a message that names the limit.

## Setup

Prerequisites: Python 3.12+ (the Anthropic SDK needs ≥ 3.10), Node 18+, and a free MongoDB Atlas cluster.

### 1. Backend

```bash
cd backend
cp .env.example .env        # then fill in real values; .env is git-ignored
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

On startup the backend creates the TTL indexes and the Atlas vector search index `vector_index`:

```json
{ "fields": [
  { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
  { "type": "filter", "path": "modality" },
  { "type": "filter", "path": "kind" }
] }
```

The index takes about a minute to become queryable the first time. In Atlas, allow your IP address, or `0.0.0.0/0` for a hosted backend, under **Network Access**.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev                 # http://localhost:5173, proxies /api to :8000
```

### Environment variables

`backend/.env` (see `backend/.env.example`; it contains placeholders only):

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Gemini embeddings |
| `ANTHROPIC_API_KEY` | Claude answers |
| `MONGODB_URI`, `MONGODB_DB`, `MONGODB_COLLECTION` | Atlas cluster |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION` | S3 uploads |
| `S3_USER_FOLDER` | Your name: the folder under `rag-demo/` |
| `CLAUDE_MODEL` | Optional, defaults to `claude-haiku-5-5` |
| `CORS_ORIGINS` | Comma-separated frontend origins, for example your deployed frontend URL |

`frontend/.env`: set `VITE_API_URL` to the backend URL for production builds.

## Deploy

- **Backend** (Render, Railway or similar): root `backend/`, build `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, health check `/api/health`. Set the variables above in the host's dashboard, not in the repo, plus `PYTHON_VERSION=3.12.8`.
  - Pick a **US region** (e.g. Render Oregon). The Gemini API rejects requests from some server locations with "User location is not supported"; this happened on Render Singapore.
  - MongoDB Atlas → Network Access must allow `0.0.0.0/0`, because free hosts have no fixed IP.
- **Frontend** (Vercel or Netlify): root `frontend/`, build `npm run build`, output `dist/`, with `VITE_API_URL` set to the backend URL. Add the frontend URL to the backend's `CORS_ORIGINS`. Changing `VITE_API_URL` needs a redeploy, because Vite reads it at build time.

## Sample data

[`samples/`](samples/) has 17 files covering every type (text, PDF, image, audio, video), plus over-limit files to test the rejections. Uploaded files are deleted after 7 days, so re-upload the samples whenever the library is empty. [`samples/README.md`](samples/README.md) has questions to try and a one-line command that uploads everything.

## Keeping keys out of the repo

`.env` is in `.gitignore`. Run `git status` before every commit and make sure no `.env` file is staged. To check the whole history:

```bash
git log -p | grep -iE "AKIA|sk-ant-|AIza|mongodb\+srv://[^<]" || echo "clean"
```
