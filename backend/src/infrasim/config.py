from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    mongodb_uri: str = "mongodb://127.0.0.1:27018"
    mongodb_database: str = "infrasim"
    mongodb_timeout_ms: int = 2000
    allowed_hosts: tuple[str, ...] = (
        "127.0.0.1",
        "localhost",
        "::1",
        "testserver",
    )
