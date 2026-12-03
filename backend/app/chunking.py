from dataclasses import dataclass

from .config import CHUNK_OVERLAP, CHUNK_WORDS


@dataclass
class Chunk:
    text: str
    page_start: int | None = None
    page_end: int | None = None


def chunk_words(words: list[str], pages: list[int] | None = None,
                size: int = CHUNK_WORDS, overlap: int = CHUNK_OVERLAP) -> list[Chunk]:
    """Split words into ~`size`-word windows that overlap by `overlap` words."""
    chunks: list[Chunk] = []
    step = size - overlap
    for start in range(0, max(len(words), 1), step):
        window = words[start:start + size]
        if not window:
            break
        c = Chunk(text=" ".join(window))
        if pages:
            c.page_start, c.page_end = pages[start], pages[start + len(window) - 1]
        chunks.append(c)
        if start + size >= len(words):
            break
    return chunks


def chunk_text(text: str) -> list[Chunk]:
    return chunk_words(text.split())


def chunk_pdf(page_texts: list[str]) -> list[Chunk]:
    words: list[str] = []
    pages: list[int] = []
    for i, t in enumerate(page_texts, start=1):
        w = t.split()
        words.extend(w)
        pages.extend([i] * len(w))
    return chunk_words(words, pages)
