"""Runtime configuration: loads .env values without ever exposing them."""

from __future__ import annotations

import os
from pathlib import Path


def load_env(path: str | Path = ".env") -> None:
    """Set variables from a .env file into the environment.

    Existing environment variables win. Values are never returned, printed,
    logged or written anywhere.
    """
    file = Path(path)
    if not file.exists():
        return
    for line in file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip("'\"")
        if key and key not in os.environ:
            os.environ[key] = value


def require_env(name: str) -> str:
    """Return a required environment variable, or exit with a safe message."""
    try:
        return os.environ[name]
    except KeyError:
        raise SystemExit(
            f"Missing required environment variable {name}; fill in .env (see .env.example)"
        ) from None
