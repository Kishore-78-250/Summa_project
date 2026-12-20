from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Invoice Intelligence API"
    api_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./invoice-intelligence.db"
    jwt_secret: str = "local-development-only-change-this-secret-32"
    jwt_issuer: str = "invoice-intelligence"
    token_minutes: int = 60
    upload_max_bytes: int = 15 * 1024 * 1024
    blob_mode: str = "local"
    blob_local_path: str = "./data/documents"
    azure_storage_connection_string: str | None = None
    queue_mode: str = "local"
    azure_service_bus_connection_string: str | None = None
    service_bus_queue: str = "invoice-processing"
    cors_origins: str = "http://localhost:5173,http://localhost:4173"
    demo_admin_email: str = "ap@demo.local"
    demo_admin_password: str = "local-dev-only"


@lru_cache
def get_settings() -> Settings:
    return Settings()
