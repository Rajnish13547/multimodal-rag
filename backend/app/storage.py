"""S3 uploads. The key can only write under rag-demo/<name>/ (no list, no delete)."""
import uuid

import boto3

from .config import AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_BUCKET, S3_REGION, S3_USER_FOLDER

s3 = boto3.client(
    "s3",
    aws_access_key_id=AWS_ACCESS_KEY_ID,
    aws_secret_access_key=AWS_SECRET_ACCESS_KEY,
    region_name=S3_REGION,
)


def upload(data: bytes, ext: str, content_type: str) -> tuple[str, str]:
    """Upload bytes and return (key, public_url). No ACL: the bucket policy makes it public."""
    key = f"rag-demo/{S3_USER_FOLDER}/{uuid.uuid4().hex}{ext}"
    s3.put_object(Bucket=S3_BUCKET, Key=key, Body=data, ContentType=content_type)
    return key, f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/{key}"
