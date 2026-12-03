"""Gemini embeddings (gemini-embedding-2, 768 dims).

gemini-embedding-2 has no task_type; the task goes into the text as a prefix.
Media (images, audio, video) is embedded directly from bytes, with no text prefix.
Vectors at 768 dims come back already normalized.
"""
import io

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
