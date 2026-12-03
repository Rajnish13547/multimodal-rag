import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")

MONGODB_URI = os.getenv("MONGODB_URI", "")
MONGODB_DB = os.getenv("MONGODB_DB", "multimodal_rag")
MONGODB_COLLECTION = os.getenv("MONGODB_COLLECTION", "items")

AWS_ACCESS_KEY_ID = os.getenv("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "")
S3_BUCKET = os.getenv("S3_BUCKET", "")
S3_REGION = os.getenv("S3_REGION", "")
S3_USER_FOLDER = os.getenv("S3_USER_FOLDER", "rajnish")

CLAUDE_MODEL = os.getenv("CLAUDE_MODEL", "claude-haiku-5-5")
EMBED_MODEL = "gemini-embedding-2"
EMBED_DIM = 768

# Browsers send the origin without a trailing slash, so strip any from the setting.
CORS_ORIGINS = [o.strip().rstrip("/") for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]

# Files (and their embeddings) expire after 7 days.
RETENTION_SECONDS = 7 * 24 * 3600

# Chunking for text and PDFs.
CHUNK_WORDS = 500
CHUNK_OVERLAP = 50

# Per-type limits. Kept well under Gemini's per-input limits
# (audio <= 180 s, video <= 120 s, 8192 tokens per input).
MAX_FILES_PER_TYPE = 20
MB = 1024 * 1024
LIMITS = {
    "text": {"exts": [".txt"], "max_bytes": 1 * MB, "label": "Text (.txt, 1 MB)"},
    "pdf": {"exts": [".pdf"], "max_bytes": 10 * MB, "max_pages": 50, "label": "PDF (.pdf, 10 MB, 50 pages)"},
    "image": {"exts": [".png", ".jpg", ".jpeg", ".webp"], "max_bytes": 5 * MB, "label": "Image (PNG/JPG/WEBP, 5 MB)"},
    "audio": {"exts": [".mp3", ".wav"], "max_bytes": 10 * MB, "max_seconds": 60, "label": "Audio (MP3/WAV, 10 MB, 60 s)"},
    "video": {"exts": [".mp4"], "max_bytes": 20 * MB, "max_seconds": 30, "label": "Video (MP4, 20 MB, 30 s)"},
}

CONTENT_TYPES = {
    ".txt": "text/plain; charset=utf-8",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
}

# Similarity cutoffs (Atlas cosine score = (1 + cos) / 2), per kind of match.
# Cross-modal matches (text query -> image) score lower than same-modality ones.
# Measured with gemini-embedding-2 on real photos: text->image/video matches ~0.81-0.85,
# unrelated ones ~0.78-0.80; text->text unrelated ~0.79.
SCORE_CUTOFFS = {
    "text": float(os.getenv("CUTOFF_TEXT", "0.82")),
    "image": float(os.getenv("CUTOFF_IMAGE", "0.80")),
    "audio": float(os.getenv("CUTOFF_AUDIO", "0.77")),
    "video": float(os.getenv("CUTOFF_VIDEO", "0.80")),
}
# File->file search within the same modality, or between images and video (a video is a
# series of images, so those pairs score high), uses a stricter cutoff.
SAME_MODALITY_CUTOFF = float(os.getenv("CUTOFF_SAME_MODALITY", "0.85"))
# Text questions: a hit must score at least this much above the item's own baseline
# (its mean score against unrelated reference questions). Measured: relevant matches
# lifted 0.07-0.12, unrelated ones at most ~0.05.
LIFT_CUTOFF = float(os.getenv("CUTOFF_LIFT", "0.06"))
# File search: a hit must also be within this margin of the best hit of its modality.
RELATIVE_MARGIN = float(os.getenv("CUTOFF_MARGIN", "0.06"))
