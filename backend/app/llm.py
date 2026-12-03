"""Claude writes the chat answer from retrieved text chunks, and captions images at upload."""
import base64
import io
import logging

import anthropic
from PIL import Image, ImageOps

from .config import ANTHROPIC_API_KEY, CLAUDE_MODEL

_client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
log = logging.getLogger("rag")

SYSTEM = (
    "You answer questions about the user's uploaded files. Use only the numbered text sources provided. "
    "Cite sources inline as [1], [2]. If the sources don't answer the question, say so briefly "
    "instead of guessing. Keep answers short and plain. Matching images, audio and video are shown "
    "to the user separately next to your answer, so don't say whether any exist; just answer from the text."
)


def answer(question: str, sources: list[dict]) -> str:
    if not sources:
        return ""
    blocks = []
    for i, s in enumerate(sources, start=1):
        where = s["filename"]
        if s.get("page_start"):
            where += f", p. {s['page_start']}" + (f"-{s['page_end']}" if s["page_end"] != s["page_start"] else "")
        blocks.append(f"[{i}] ({where})\n{s['text']}")
    prompt = "Sources:\n\n" + "\n\n".join(blocks) + f"\n\nQuestion: {question}"

    try:
        msg = _client.messages.create(
            model=CLAUDE_MODEL,
            max_tokens=2048,
            system=SYSTEM,
            output_config={"effort": "low"},
            messages=[{"role": "user", "content": prompt}],
        )
    except anthropic.RateLimitError:
        return "Claude is rate-limited right now; the matching items are shown below."
    except anthropic.APIStatusError as e:
        return f"Claude returned an error ({e.status_code}); the matching items are shown below."
    except anthropic.APIConnectionError:
        return "Could not reach Claude; the matching items are shown below."

    if msg.stop_reason == "refusal":
        return "Claude declined to answer this question."
    return "".join(b.text for b in msg.content if b.type == "text").strip()


# ---------- image captions ----------
CAPTION_PROMPT = (
    "Describe this image in one or two plain sentences for a search index: the main subjects, "
    "what they are doing or their state (for example on/off, open/closed), the setting, notable "
    "colors, and any readable text. No preamble, no speculation."
)
_MAX_EDGE = 1024


def _jpeg_for_claude(data: bytes) -> bytes:
    """Downscale to <= 1024 px and re-encode as JPEG: fewer tokens, well under Claude's 5 MB image limit."""
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((_MAX_EDGE, _MAX_EDGE))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def caption(data: bytes) -> str | None:
    """Return a short caption for an image, or None if captioning fails (uploads still succeed)."""
    try:
        jpeg = _jpeg_for_claude(data)
        msg = _client.messages.create(
            model=CLAUDE_MODEL,
            max_tokens=400,
            output_config={"effort": "low"},
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                             "data": base64.standard_b64encode(jpeg).decode("ascii")}},
                {"type": "text", "text": CAPTION_PROMPT},
            ]}],
        )
    except (anthropic.APIError, OSError, ValueError) as e:
        log.warning("Captioning failed: %s", e)
        return None
    if msg.stop_reason == "refusal":
        return None
    text = "".join(b.text for b in msg.content if b.type == "text").strip()
    return text or None
