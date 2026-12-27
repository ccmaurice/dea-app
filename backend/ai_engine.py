"""Strictly local open-weight Ollama client (NO paid third-party AI APIs ever)."""

from __future__ import annotations

import json
import sqlite3
import time
import urllib.error
import urllib.request
from typing import Any

from backend.database import get_config_dict, new_id, utc_now


def _log_inference(
    conn: sqlite3.Connection,
    model_name: str,
    task_type: str,
    latency_ms: int,
    status: str,
    error_message: str = "",
) -> None:
    conn.execute(
        """INSERT INTO inference_logs (id, model_name, task_type, latency_ms, status, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (new_id(), model_name, task_type, latency_ms, status, error_message[:500], utc_now()),
    )


def get_ollama_status(endpoint: str, timeout: int = 3) -> dict[str, Any]:
    url = endpoint.rstrip("/") + "/api/tags"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
            return {"reachable": True, "endpoint": endpoint, "models": models}
    except Exception as exc:
        return {"reachable": False, "endpoint": endpoint, "models": [], "error": str(exc)}


def call_local_chat(
    conn: sqlite3.Connection,
    messages: list[dict[str, str]],
    task_type: str = "assessment",
    model_override: str | None = None,
    temperature: float = 0.25,
    timeout: int = 120,
    expect_json: bool = False,
) -> dict[str, Any]:
    """Call local Ollama `/api/chat`. Never falls back to any external/paid AI API."""
    cfg = get_config_dict(conn)
    endpoint = cfg["ollama_url"].rstrip("/")
    model = (model_override or cfg["chat_model"]).strip()

    body: dict[str, Any] = {
        "model": model,
        "stream": False,
        "keep_alive": "10m",
        "options": {
            "temperature": temperature,
            "num_ctx": 2048,
            "num_predict": 380,
        },
        "messages": messages,
    }
    if expect_json:
        body["format"] = "json"
    # Note: deepseek-r1 can return empty content with think=false + format=json on some Ollama versions;
    # keep think=false only for qwen3 models.
    if model.lower().startswith("qwen3"):
        body["think"] = False

    req = urllib.request.Request(
        endpoint + "/api/chat",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        latency = int((time.perf_counter() - t0) * 1000)
        msg = raw.get("message") or {}
        content = (msg.get("content") or "").strip()
        if not content:
            content = (msg.get("thinking") or "").strip()
        if "<think>" in content and "</think>" in content:
            content = content.split("</think>", 1)[1].strip()
        if not content:
            _log_inference(conn, model, task_type, latency, "error", "Empty response from Ollama")
            raise RuntimeError("Ollama returned an empty response.")
        _log_inference(conn, model, task_type, latency, "ok")
        return {"content": content, "model": model, "latency_ms": latency}
    except TimeoutError as exc:
        latency = int((time.perf_counter() - t0) * 1000)
        _log_inference(conn, model, task_type, latency, "timeout", f"Model exceeded {timeout}s timeout on local hardware")
        raise TimeoutError(
            f"Model '{model}' is running but timed out after {timeout}s on this CPU. "
            "Pull a smaller/faster model (e.g. `ollama pull qwen2.5:3b` or `qwen3:4b`) for quicker grading."
        ) from exc
    except (urllib.error.URLError, OSError) as exc:
        latency = int((time.perf_counter() - t0) * 1000)
        is_to = "timed out" in str(exc).lower()
        _log_inference(conn, model, task_type, latency, "timeout" if is_to else "unreachable", str(exc))
        if is_to:
            raise TimeoutError(
                f"Model '{model}' is running but timed out after {timeout}s on this CPU. "
                "Try a smaller model (`ollama pull qwen2.5:3b` or `qwen3:4b`)."
            ) from exc
        raise ConnectionError(
            f"Local Ollama server at {endpoint} is unreachable ({exc}). "
            f"Make sure Ollama is running (`ollama serve`) and model '{model}' is pulled (`ollama pull {model}`)."
        ) from exc
    except Exception as exc:
        latency = int((time.perf_counter() - t0) * 1000)
        _log_inference(conn, model, task_type, latency, "error", str(exc))
        raise
