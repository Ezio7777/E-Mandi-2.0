import uuid
from datetime import datetime

from pydantic import Field

from app.schemas.common import CamelModel


class UploadInitRequest(CamelModel):
    listing_id: uuid.UUID
    filename: str = Field(min_length=1, max_length=255)  # informational only; never used to build keys
    content_type: str = Field(max_length=100)
    size_bytes: int = Field(gt=0)
    replace_image_id: uuid.UUID | None = None


class ProfileUploadInitRequest(CamelModel):
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(max_length=100)
    size_bytes: int = Field(gt=0)


class UploadInitResponse(CamelModel):
    upload_token: str  # signed grant; must be echoed to /confirm
    url: str  # S3 presigned POST target
    fields: dict[str, str]  # send ALL of these as multipart form fields BEFORE the "file" field (S3 POST only)
    object_key: str  # storage key the file will live under (server-generated)
    expires_in: int
    max_bytes: int
    method: str = "POST"  # "POST" = multipart form with `fields` then `file` (S3). "PUT" = send the raw file as the body (Supabase)
    headers: dict[str, str] = {}  # headers to send with the upload request (e.g. Content-Type for PUT)


class UploadConfirmRequest(CamelModel):
    upload_token: str = Field(min_length=20, max_length=4096)


class ImageOut(CamelModel):
    id: uuid.UUID
    listing_id: uuid.UUID
    url: str
    content_type: str
    size_bytes: int
    width: int
    height: int
    is_primary: bool
    created_at: datetime


class AvatarOut(CamelModel):
    url: str


from app.schemas.pricing import CamelModel  # noqa: E402


class UploadInitIn(CamelModel):
    listing_id: uuid.UUID
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(max_length=100)
    size_bytes: int = Field(gt=0)
    replace_image_id: uuid.UUID | None = None


class UploadInitOut(CamelModel):
    """Frontend contract: { uploadUrl, fields?, objectKey } (+ the grant token to echo to /uploads/confirm)."""
    upload_url: str
    fields: dict[str, str]
    object_key: str
    upload_token: str
    expires_in: int
    max_bytes: int
    method: str = "POST"
    headers: dict[str, str] = {}


class UploadConfirmIn(CamelModel):
    upload_token: str = Field(min_length=20, max_length=4096)


class UploadedImageOut(CamelModel):
    id: uuid.UUID
    listing_id: uuid.UUID
    url: str
    content_type: str
    size_bytes: int
    width: int
    height: int
    is_primary: bool
    created_at: datetime
