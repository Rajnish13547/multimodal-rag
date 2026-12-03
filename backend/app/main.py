import logging
import threading
import urllib.request
import uuid
from datetime import datetime, timezone

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from google.genai import errors as genai_errors

from . import db, embeddings, llm, storage
from .chunking import Chunk, chunk_pdf, chunk_text
from .config import (CORS_ORIGINS, LIFT_CUTOFF, LIMITS, MAX_FILES_PER_TYPE, RELATIVE_MARGIN, SAME_MODALITY_CUTOFF,
                     SCORE_CUTOFFS)
from .validation import ValidatedFile, ValidationError, validate

log = logging.getLogger("rag")
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Multimodal RAG")
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_UPLOAD_READ = max(spec["max_bytes"] for spec in LIMITS.values()) + 1
MAX_TEXT_SOURCES = 6
MAX_MEDIA_RESULTS = 12
QUERY_CHUNKS = 3  # chunks of an attached text/PDF used as queries


def _ensure_indexes() -> None:
    try:
        db.ensure_indexes()
    except Exception as e:  # keep serving; requests report their own errors
        log.warning("Could not ensure indexes: %s", e)
    try:
        n = db.backfill_baselines(embeddings.baseline, embeddings.REF_VERSION)
        if n:
            log.info("Stored baselines for %d items", n)
    except Exception as e:  # search falls back to fixed cutoffs for items without one
        log.warning("Could not backfill baselines: %s", e)
    try:
        n = _backfill_captions()
        if n:
            log.info("Captioned %d existing images", n)
    except Exception as e:
        log.warning("Could not backfill captions: %s", e)


@app.on_event("startup")
def _startup() -> None:
    # In a thread so an unreachable database doesn't block the server from starting.
    threading.Thread(target=_ensure_indexes, daemon=True).start()


def _read(upload: UploadFile) -> bytes:
    # Read one byte past the largest limit so oversize files are caught without reading them whole.
    return upload.file.read(MAX_UPLOAD_READ)


def _chunks_for(vf: ValidatedFile) -> list[Chunk]:
    return chunk_text(vf.text) if vf.kind == "text" else chunk_pdf(vf.page_texts)


def _modality(kind: str) -> str:
    return "text" if kind in ("text", "pdf") else kind


# ---------- routes ----------

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/limits")
def limits():
    return {"limits": LIMITS, "max_files_per_type": MAX_FILES_PER_TYPE}


@app.get("/api/files")
def list_files():
    try:
        docs = list(db.files.find({}, {"_id": 0}).sort("created_at", -1))
    except Exception as e:
        log.warning("list files failed: %s", e)
        raise HTTPException(503, "Can't reach the database. Check MONGODB_URI and Atlas network access.")
    for d in docs:
        d["created_at"] = d["created_at"].isoformat()
    return {"files": docs}


@app.post("/api/upload")
def upload(files: list[UploadFile] = File(...)):
    results = []
    for f in files:
        try:
            results.append({"filename": f.filename, "ok": True, "file": _ingest(f.filename, _read(f))})
        except ValidationError as e:
            results.append({"filename": f.filename, "ok": False, "error": str(e)})
        except genai_errors.APIError as e:
            log.exception("embedding failed")
            results.append({"filename": f.filename, "ok": False, "error": f"Embedding failed: {e.message or e}"})
        except (ClientError, BotoCoreError) as e:
            log.exception("s3 upload failed")
            results.append({"filename": f.filename, "ok": False, "error": f"Upload to storage failed: {e}"})
        except Exception as e:  # network errors, database errors
            log.exception("ingest failed")
            results.append({"filename": f.filename, "ok": False, "error": f"Upload failed: {type(e).__name__}"})
    return {"results": results}


def _store_caption(meta: dict, caption: str) -> None:
    """Index an image caption as a text record pointing at the same file (idempotent)."""
    vec = embeddings.embed_documents([caption], title="none")[0]
    doc = {k: meta[k] for k in ("file_id", "kind", "filename", "url", "content_type", "created_at")}
    doc.update(modality="caption", chunk_index=1, text=caption, page_start=None, page_end=None, embedding=vec,
               baseline=embeddings.baseline(vec), baseline_v=embeddings.REF_VERSION)
    db.items.update_one({"file_id": meta["file_id"], "modality": "caption"}, {"$set": doc}, upsert=True)


def _backfill_captions() -> int:
    """Caption images uploaded before captioning existed."""
    n = 0
    for f in db.files.find({"kind": "image", "caption": {"$exists": False}}):
        data = urllib.request.urlopen(f["url"], timeout=60).read()
        caption = llm.caption(data)
        if not caption:
            continue
        _store_caption(f, caption)
        db.items.update_one({"file_id": f["file_id"], "modality": "image"}, {"$set": {"caption": caption}})
        db.files.update_one({"file_id": f["file_id"]}, {"$set": {"caption": caption}})
        n += 1
    return n


def _ingest(filename: str, data: bytes) -> dict:
    vf = validate(filename, data)
    count = db.files.count_documents({"kind": vf.kind})
    if count >= MAX_FILES_PER_TYPE:
        raise ValidationError(f"You already have {count} {vf.kind} files; the limit is {MAX_FILES_PER_TYPE} per type.")

    # Embed first so a Gemini failure doesn't leave an orphan object in S3 (the key can't delete).
    modality = _modality(vf.kind)
    if modality == "text":
        chunks = _chunks_for(vf)
        vectors = embeddings.embed_documents([c.text for c in chunks], title=filename)
    else:
        chunks = [Chunk(text="")]
        vectors = [embeddings.embed_media(vf.data, vf.content_type)]
    # Images also get a Claude caption, indexed as text, so descriptive questions match too.
    caption = llm.caption(vf.data) if vf.kind == "image" else None

    key, url = storage.upload(vf.data, vf.ext, vf.content_type)
    file_id = uuid.uuid4().hex
    now = datetime.now(timezone.utc)
    meta = {
        "file_id": file_id, "kind": vf.kind, "modality": modality, "filename": filename,
        "url": url, "content_type": vf.content_type, "created_at": now,
    }
    db.items.insert_many([
        {**meta, "chunk_index": i, "text": c.text, "page_start": c.page_start, "page_end": c.page_end, "embedding": v,
         "baseline": embeddings.baseline(v), "baseline_v": embeddings.REF_VERSION,
         **({"caption": caption} if caption else {})}
        for i, (c, v) in enumerate(zip(chunks, vectors))
    ])
    if caption:
        try:
            _store_caption(meta, caption)
        except Exception as e:  # the image itself is indexed; the caption is a bonus
            log.warning("Could not index caption for %s: %s", filename, e)
    file_doc = {
        **meta, "s3_key": key, "size": len(vf.data), "chunks": len(chunks),
        "pages": vf.pages, "duration": vf.duration, **({"caption": caption} if caption else {}),
    }
    db.files.insert_one(dict(file_doc))
    file_doc["created_at"] = now.isoformat()
    return file_doc


@app.post("/api/chat")
def chat(message: str = Form(""), file: UploadFile | None = File(None)):
    message = message.strip()
    if not message and file is None:
        raise HTTPException(400, "Type a message or attach a file.")

    query_modality = "text"
    if file is not None:
        try:
            vf = validate(file.filename, _read(file))
        except ValidationError as e:
            raise HTTPException(400, str(e))
        query_modality = _modality(vf.kind)
        try:
            if query_modality == "text":
                chunks = _chunks_for(vf)[:QUERY_CHUNKS]
                vectors = embeddings.embed_documents([c.text for c in chunks], title=vf.filename)
            else:
                vectors = [embeddings.embed_media(vf.data, vf.content_type)]
        except Exception as e:
            log.exception("query embedding failed")
            raise HTTPException(502, f"Embedding failed: {getattr(e, 'message', None) or type(e).__name__}")
    else:
        try:
            vectors = [embeddings.embed_query(message)]
        except Exception as e:
            log.exception("query embedding failed")
            raise HTTPException(502, f"Embedding failed: {getattr(e, 'message', None) or type(e).__name__}")

    try:
        hits = _search(vectors, query_modality, by_file=file is not None)
    except RuntimeError as e:
        raise HTTPException(503, str(e))

    text_hits = [h for h in hits if h["modality"] == "text"][:MAX_TEXT_SOURCES]
    media_hits = [h for h in hits if h["modality"] != "text"][:MAX_MEDIA_RESULTS]

    answer = ""
    if message and text_hits:
        answer = llm.answer(message, text_hits)
    elif not hits:
        answer = "No matching items found."

    return {"answer": answer, "text": text_hits, "media": media_hits}


VISUAL = {"image", "video"}
EXACT_MATCH = 0.99


def _cutoff(query_modality: str, hit_modality: str, by_file: bool) -> float:
    if by_file and (query_modality == hit_modality or {query_modality, hit_modality} <= VISUAL):
        return SAME_MODALITY_CUTOFF
    return SCORE_CUTOFFS[hit_modality]


def _relevant(h: dict, query_modality: str, by_file: bool) -> bool:
    # Text questions: compare with the item's own baseline, since items differ in how
    # high they score against everything. Fall back to fixed cutoffs without one.
    if not by_file and h.get("baseline") is not None:
        return h["score"] - h["baseline"] >= LIFT_CUTOFF
    if h["modality"] == "caption":
        # Captions are text: useful when the attachment is a document, noise for media attachments.
        return query_modality == "text" and h["score"] >= _cutoff("text", "text", by_file)
    return h["score"] >= _cutoff(query_modality, h["modality"], by_file)


def _search(vectors: list[list[float]], query_modality: str, by_file: bool) -> list[dict]:
    best: dict[tuple, dict] = {}
    for v in vectors:
        for h in db.vector_search(v, limit=40):
            if not _relevant(h, query_modality, by_file):
                continue
            if h["modality"] == "caption":  # a caption match is a match on its image
                h.update(modality="image", caption=h["text"], text="", chunk_index=0)
            # Text: one entry per chunk. Media: one entry per file.
            key = (h["file_id"], h["chunk_index"]) if h["modality"] == "text" else (h["file_id"],)
            if key in best and not h.get("caption"):
                h["caption"] = best[key].get("caption")
            if key not in best or h["score"] > best[key]["score"]:
                h.pop("_id", None)
                h["created_at"] = h["created_at"].isoformat()
                h["score"] = round(h["score"], 4)
                h.pop("baseline", None)
                h.pop("baseline_v", None)
                best[key] = h
    hits = sorted(best.values(), key=lambda h: h["score"], reverse=True)
    if not by_file:
        return hits
    # Margin from the best hit per modality, ignoring exact copies of the attachment (score ~1.0),
    # so an identical file doesn't push near-duplicates (e.g. a black-and-white version) out.
    top: dict[str, float] = {}
    for h in hits:
        if h["score"] < EXACT_MATCH:
            top.setdefault(h["modality"], h["score"])
    return [h for h in hits if h["score"] >= EXACT_MATCH or h["score"] >= top[h["modality"]] - RELATIVE_MARGIN]
