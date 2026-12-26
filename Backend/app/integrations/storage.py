"""Chooses the object-storage driver from STORAGE_DRIVER. Everything else depends on the ObjectStorage protocol only."""
from app.core.config import Settings
from app.integrations.aws.s3 import ObjectStorage, S3Storage
from app.integrations.supabase.storage import SupabaseStorage


def build_storage(settings: Settings) -> ObjectStorage:
    if settings.STORAGE_DRIVER == "supabase":
        return SupabaseStorage(settings)
    return S3Storage(settings)
