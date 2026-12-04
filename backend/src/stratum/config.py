import base64
import json
import os
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_ARTIFACT_DIR = str(_REPO_ROOT / ".runtime" / "artifacts" / "ml")
_DEFAULT_ENV_FILE = str(_REPO_ROOT / ".env")


_LOOPBACK_MONGO_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def is_remote_mongodb_uri(uri: str) -> bool:
    """Return True when URI targets Atlas (`mongodb+srv://`) or a non-loopback host."""
    s = uri.strip()
    if s.startswith("mongodb+srv://"):
        return True
    if not s.startswith("mongodb://"):
        return True
    authority = s[len("mongodb://") :].split("/", 1)[0].split("?", 1)[0]
    host_part = authority.rsplit("@", 1)[-1]
    hosts = [h.strip() for h in host_part.split(",") if h.strip()]
    if not hosts:
        return True
    for h in hosts:
        hostname = h.strip("[]").split(":", 1)[0].lower()
        if hostname not in _LOOPBACK_MONGO_HOSTS:
            return True
    return False


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=_DEFAULT_ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    mongodb_uri: str = "mongodb://127.0.0.1:27018"
    mongodb_database: str = "stratum"
    mongodb_timeout_ms: int = 2000
    mongodb_max_pool_size: int = 20
    artifact_dir: str = _DEFAULT_ARTIFACT_DIR
    allowed_hosts: Annotated[tuple[str, ...], NoDecode] = (
        "127.0.0.1",
        "localhost",
        "::1",
        "testserver",
    )
    cors_origins: Annotated[tuple[str, ...], NoDecode] = ()

    # Hosted single-service & memory-bounded deployment controls
    embedded_worker_enabled: bool = False
    worker_restart_base_delay_s: float = 1.0
    worker_restart_max_delay_s: float = 30.0
    worker_max_restarts: int = 10
    artifact_storage_backend: Literal["auto", "local", "gridfs"] = "auto"
    max_artifact_storage_bytes_per_user: int = 25 * 1024 * 1024
    memory_limit_mb: int = 0

    # Authentication & multi-user isolation
    auth_mode: Literal["local_dev", "clerk"] = "local_dev"
    clerk_publishable_key: str = Field(
        default="",
        validation_alias=AliasChoices(
            "CLERK_PUBLISHABLE_KEY",
            "VITE_CLERK_PUBLISHABLE_KEY",
            "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
        ),
    )
    clerk_issuer: str = ""
    clerk_jwks_url: str = ""
    clerk_authorized_parties: Annotated[tuple[str, ...], NoDecode] = ()
    clerk_secret_key: str = ""
    clerk_webhook_secret: str = ""

    @field_validator("allowed_hosts", "cors_origins", "clerk_authorized_parties", mode="before")
    @classmethod
    def _parse_str_tuple(cls, v: Any) -> tuple[str, ...]:
        if v is None or v == "":
            return ()
        if isinstance(v, (list, tuple)):
            return tuple(str(x).strip() for x in v if str(x).strip())
        if isinstance(v, str):
            s = v.strip()
            if s.startswith("["):
                try:
                    parsed = json.loads(s)
                    if isinstance(parsed, list):
                        return tuple(str(x).strip() for x in parsed if str(x).strip())
                except json.JSONDecodeError:
                    s = s.strip("[]")
            return tuple(part.strip().strip("\"'") for part in s.split(",") if part.strip().strip("\"'"))
        return tuple(v)

    @model_validator(mode="after")
    def _adjust_remote_mongo_timeout(self) -> "Settings":
        if is_remote_mongodb_uri(self.mongodb_uri) and self.mongodb_timeout_ms <= 2000:
            self.mongodb_timeout_ms = 10000
        return self

    @model_validator(mode="after")
    def _include_render_external_hostname(self) -> "Settings":
        render_host = os.environ.get("RENDER_EXTERNAL_HOSTNAME", "").strip().lower()
        if render_host and render_host not in {h.lower() for h in self.allowed_hosts}:
            self.allowed_hosts = (*self.allowed_hosts, render_host)
        return self

    @model_validator(mode="after")
    def _derive_clerk_urls_if_placeholder(self) -> "Settings":
        if self.auth_mode != "clerk":
            return self
        iss_placeholder = not self.clerk_issuer or "YOUR_INSTANCE" in self.clerk_issuer
        jwks_placeholder = not self.clerk_jwks_url or "YOUR_INSTANCE" in self.clerk_jwks_url
        if (iss_placeholder or jwks_placeholder) and self.clerk_publishable_key.startswith(("pk_test_", "pk_live_")):
            try:
                b64 = self.clerk_publishable_key.split("_", 2)[-1]
                b64 += "=" * (-len(b64) % 4)
                host = base64.b64decode(b64).decode("utf-8").rstrip("$").strip()
                if host and "." in host:
                    if iss_placeholder:
                        self.clerk_issuer = f"https://{host}"
                    if jwks_placeholder:
                        self.clerk_jwks_url = f"https://{host}/.well-known/jwks.json"
            except Exception:
                pass
        if "YOUR_INSTANCE" in self.clerk_issuer:
            self.clerk_issuer = ""
        if "YOUR_INSTANCE" in self.clerk_jwks_url:
            self.clerk_jwks_url = ""
        return self

    # Per-user rate limits and resource quotas
    rate_limit_per_minute: int = 120
    max_projects_per_user: int = 25
    max_active_jobs_per_user: int = 3
    max_datasets_per_user: int = 10
    max_models_per_user: int = 10
    max_reports_per_user: int = 50
