"""Claude writes the chat answer from retrieved text chunks only."""
import anthropic

from .config import ANTHROPIC_API_KEY, CLAUDE_MODEL

_client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)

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
