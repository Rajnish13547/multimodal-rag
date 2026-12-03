"""Gemini embeddings (gemini-embedding-2, 768 dims).

gemini-embedding-2 has no task_type; the task goes into the text as a prefix.
Media (images, audio, video) is embedded directly from bytes, with no text prefix.
Vectors at 768 dims come back already normalized.
"""
import io
import threading

from google import genai
from google.genai import types
from PIL import Image

from .config import EMBED_DIM, EMBED_MODEL, GEMINI_API_KEY

_client = genai.Client(api_key=GEMINI_API_KEY)
_CONFIG = types.EmbedContentConfig(output_dimensionality=EMBED_DIM)
_BATCH = 20


def _embed(contents: list[types.Content]) -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(0, len(contents), _BATCH):
        res = _client.models.embed_content(model=EMBED_MODEL, contents=contents[i:i + _BATCH], config=_CONFIG)
        out.extend(e.values for e in res.embeddings)
    return out


def embed_documents(texts: list[str], title: str) -> list[list[float]]:
    """Embed text chunks for storage (retrieval-document format)."""
    contents = [types.Content(parts=[types.Part.from_text(text=f"title: {title} | text: {t}")]) for t in texts]
    return _embed(contents)


def embed_query(text: str) -> list[float]:
    """Embed a search query (retrieval-query format)."""
    contents = [types.Content(parts=[types.Part.from_text(text=f"task: search result | query: {text}")])]
    return _embed(contents)[0]


def _media_part(data: bytes, mime_type: str) -> types.Part:
    # Gemini embeddings take PNG/JPEG images; convert WEBP to PNG first.
    if mime_type == "image/webp":
        img = Image.open(io.BytesIO(data))
        img = img.convert("RGBA" if img.mode in ("RGBA", "LA", "P") else "RGB")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        data, mime_type = buf.getvalue(), "image/png"
    return types.Part.from_bytes(data=data, mime_type=mime_type.split(";")[0])


def embed_media(data: bytes, mime_type: str) -> list[float]:
    return _embed([types.Content(parts=[_media_part(data, mime_type)])])[0]


# ---------- per-item baselines ----------
# Some items score high against every question, others low. To judge whether a hit is
# relevant, compare its score with how the same item scores against unrelated questions.
REF_VERSION = 1  # bump when REF_QUERIES changes so stored baselines get recomputed
REF_QUERIES = [
    "what is the capital of France?", "quarterly revenue and profit", "how to bake sourdough bread",
    "football match final score", "python programming tutorial", "weather forecast for tomorrow",
    "history of the Roman empire", "how to repair a car engine", "tax filing deadline",
    "learn to play guitar chords", "election results", "symptoms of the flu",
]
_ref_vectors: list[list[float]] | None = None
_ref_lock = threading.Lock()


def _reference_vectors() -> list[list[float]]:
    global _ref_vectors
    with _ref_lock:
        if _ref_vectors is None:
            contents = [types.Content(parts=[types.Part.from_text(text=f"task: search result | query: {q}")])
                        for q in REF_QUERIES]
            _ref_vectors = _embed(contents)
        return _ref_vectors


def baseline(vector: list[float]) -> float:
    """Mean Atlas-style score, (1 + cos) / 2, of `vector` against the unrelated reference questions."""
    refs = _reference_vectors()
    return sum((1 + sum(a * b for a, b in zip(vector, r))) / 2 for r in refs) / len(refs)
