"""Validate uploads before anything is sent to S3 or Gemini."""
import io
from dataclasses import dataclass, field
from pathlib import Path

from mutagen import File as MutagenFile
from pypdf import PdfReader

from .config import CONTENT_TYPES, LIMITS, MB


class ValidationError(ValueError):
    pass


@dataclass
class ValidatedFile:
    kind: str  # text | pdf | image | audio | video
    ext: str
    content_type: str
    data: bytes
    filename: str
    duration: float | None = None
    pages: int | None = None
    page_texts: list[str] = field(default_factory=list)
    text: str | None = None


def kind_for_ext(ext: str) -> str | None:
    for kind, spec in LIMITS.items():
        if ext in spec["exts"]:
            return kind
    return None


def _check_magic(kind: str, ext: str, data: bytes) -> bool:
    head = data[:16]
    if kind == "pdf":
        return data[:1024].lstrip().startswith(b"%PDF")
    if ext == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return head[:4] == b"RIFF" and head[8:12] == b"WEBP"
    if ext == ".wav":
        return head[:4] == b"RIFF" and head[8:12] == b"WAVE"
    if ext == ".mp3":
        return head.startswith(b"ID3") or (len(head) > 1 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0)
    if ext == ".mp4":
        return data[4:8] == b"ftyp"
    return True


def _media_duration(data: bytes) -> float | None:
    try:
        f = MutagenFile(io.BytesIO(data))
    except Exception:
        return None
    if f is None or f.info is None:
        return None
    length = getattr(f.info, "length", None)
    return float(length) if length else None


def validate(filename: str, data: bytes) -> ValidatedFile:
    ext = Path(filename or "").suffix.lower()
    kind = kind_for_ext(ext)
    if kind is None:
        allowed = ", ".join(spec["label"] for spec in LIMITS.values())
        raise ValidationError(f"'{filename}': unsupported file type. Allowed: {allowed}.")
    spec = LIMITS[kind]

    if not data:
        raise ValidationError(f"'{filename}' is empty.")
    if len(data) > spec["max_bytes"]:
        raise ValidationError(
            f"'{filename}' is {len(data) / MB:.2f} MB; the limit for {kind} files is {spec['max_bytes'] // MB} MB."
        )
    if not _check_magic(kind, ext, data):
        raise ValidationError(f"'{filename}' does not look like a valid {ext} file.")

    vf = ValidatedFile(kind=kind, ext=ext, content_type=CONTENT_TYPES[ext], data=data, filename=filename)

    if kind == "text":
        try:
            vf.text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValidationError(f"'{filename}' is not UTF-8 text.")
        if not vf.text.strip():
            raise ValidationError(f"'{filename}' has no text.")

    elif kind == "pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            vf.pages = len(reader.pages)
        except Exception:
            raise ValidationError(f"'{filename}' could not be read as a PDF.")
        if vf.pages > spec["max_pages"]:
            raise ValidationError(f"'{filename}' has {vf.pages} pages; the limit is {spec['max_pages']} pages.")
        vf.page_texts = [(p.extract_text() or "") for p in reader.pages]
        if not any(t.strip() for t in vf.page_texts):
            raise ValidationError(f"'{filename}' has no extractable text (scanned PDFs are not supported).")

    elif kind in ("audio", "video"):
        vf.duration = _media_duration(data)
        if vf.duration is None:
            raise ValidationError(f"Could not read the duration of '{filename}'.")
        if vf.duration > spec["max_seconds"]:
            raise ValidationError(
                f"'{filename}' is {vf.duration:.0f} s long; the limit for {kind} is {spec['max_seconds']} s."
            )

    return vf
