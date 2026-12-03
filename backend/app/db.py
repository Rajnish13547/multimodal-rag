"""MongoDB Atlas: `files` (one doc per upload) and the vector collection (one doc per embedding)."""
import time

from pymongo import ASCENDING, MongoClient
from pymongo.errors import OperationFailure
from pymongo.operations import SearchIndexModel

from .config import EMBED_DIM, MONGODB_COLLECTION, MONGODB_DB, MONGODB_URI, RETENTION_SECONDS

VECTOR_INDEX = "vector_index"

_client = MongoClient(MONGODB_URI, appname="multimodal-rag", serverSelectionTimeoutMS=10000)
db = _client[MONGODB_DB]
items = db[MONGODB_COLLECTION]  # embeddings
files = db[f"{MONGODB_COLLECTION}_files"]  # file metadata for the sidebar


def ensure_indexes() -> None:
    # TTL: MongoDB deletes records 7 days after upload (S3 objects expire via the bucket's lifecycle rule).
    items.create_index([("created_at", ASCENDING)], expireAfterSeconds=RETENTION_SECONDS)
    files.create_index([("created_at", ASCENDING)], expireAfterSeconds=RETENTION_SECONDS)
    items.create_index([("file_id", ASCENDING)])
    files.create_index([("kind", ASCENDING)])

    existing = {ix["name"] for ix in items.list_search_indexes()}
    if VECTOR_INDEX not in existing:
        items.create_search_index(SearchIndexModel(
            name=VECTOR_INDEX,
            type="vectorSearch",
            definition={"fields": [
                {"type": "vector", "path": "embedding", "numDimensions": EMBED_DIM, "similarity": "cosine"},
                {"type": "filter", "path": "modality"},
                {"type": "filter", "path": "kind"},
            ]},
        ))


def wait_for_index(timeout: float = 120) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        for ix in items.list_search_indexes(VECTOR_INDEX):
            if ix.get("queryable"):
                return True
        time.sleep(3)
    return False


def vector_search(vector: list[float], limit: int = 30, exclude_file: str | None = None) -> list[dict]:
    stage: dict = {
        "index": VECTOR_INDEX,
        "path": "embedding",
        "queryVector": vector,
        "numCandidates": max(200, limit * 10),
        "limit": limit,
    }
    pipeline = [
        {"$vectorSearch": stage},
        {"$project": {"embedding": 0, "score": {"$meta": "vectorSearchScore"}}},
    ]
    if exclude_file:
        pipeline.append({"$match": {"file_id": {"$ne": exclude_file}}})
    try:
        return list(items.aggregate(pipeline))
    except OperationFailure as e:
        raise RuntimeError(f"Vector search failed: {e.details.get('errmsg', e)}") from e


def backfill_baselines(baseline_fn, version: int) -> int:
    """Store a baseline score on items that don't have one for the current reference set."""
    n = 0
    for doc in items.find({"baseline_v": {"$ne": version}}, {"embedding": 1}):
        items.update_one({"_id": doc["_id"]}, {"$set": {"baseline": baseline_fn(doc["embedding"]), "baseline_v": version}})
        n += 1
    return n
