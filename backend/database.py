"""Local SQLite database layer mirroring database/postgres_pgvector_schema.sql.

Develop locally with zero Docker/Postgres setup, then migrate cleanly to
PostgreSQL + pgvector when deploying to your own server.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from backend.config import DATASET_DIR, settings


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def hash_content(text: str) -> str:
    norm = " ".join((text or "").strip().lower().split())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:24]


SCHEMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schools (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    school_id TEXT REFERENCES schools(id) ON DELETE CASCADE,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS design_projects (
    id TEXT PRIMARY KEY,
    school_id TEXT REFERENCES schools(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    theme TEXT DEFAULT '',
    myp_year INTEGER NOT NULL DEFAULT 5,
    global_context TEXT DEFAULT '',
    design_brief TEXT DEFAULT '',
    learning_objectives TEXT DEFAULT '[]',
    success_criteria TEXT DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_path TEXT DEFAULT '',
    category TEXT NOT NULL,
    myp_year TEXT NOT NULL DEFAULT 'all',
    criterion TEXT NOT NULL DEFAULT 'all',
    mime_type TEXT NOT NULL DEFAULT 'text/plain',
    sha256 TEXT NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_chunks (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    metadata TEXT DEFAULT '{}',
    embedding_json TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS student_submissions (
    id TEXT PRIMARY KEY,
    myp_year INTEGER NOT NULL DEFAULT 5,
    criterion TEXT NOT NULL,
    strand TEXT DEFAULT '',
    extracted_text TEXT NOT NULL,
    source_filename TEXT DEFAULT '',
    visual_notes TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_assessments (
    id TEXT PRIMARY KEY,
    submission_id TEXT NOT NULL REFERENCES student_submissions(id) ON DELETE CASCADE,
    model_name TEXT NOT NULL,
    engine_mode TEXT NOT NULL,
    suggested_level TEXT NOT NULL,
    result_json TEXT NOT NULL,
    rag_sources_json TEXT DEFAULT '[]',
    comment_style TEXT DEFAULT 'detailed',
    teacher_comment TEXT DEFAULT '',
    teacher_override_level TEXT,
    teacher_approved INTEGER NOT NULL DEFAULT 0,
    reviewed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_examples (
    id TEXT PRIMARY KEY,
    split TEXT NOT NULL DEFAULT 'train',
    myp_year INTEGER NOT NULL DEFAULT 5,
    criterion TEXT NOT NULL,
    strand TEXT NOT NULL,
    band TEXT NOT NULL,
    student_work TEXT NOT NULL,
    evidence TEXT NOT NULL,
    gap TEXT NOT NULL,
    next_step TEXT NOT NULL,
    teacher_comment TEXT NOT NULL,
    topic TEXT DEFAULT '',
    approved INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT UNIQUE NOT NULL,
    version_tag TEXT NOT NULL DEFAULT 'v1',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inference_logs (
    id TEXT PRIMARY KEY,
    model_name TEXT NOT NULL,
    task_type TEXT NOT NULL,
    latency_ms INTEGER DEFAULT 0,
    status TEXT NOT NULL,
    error_message TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_versions (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    base_model TEXT NOT NULL,
    dataset_version TEXT DEFAULT 'v1',
    eval_metrics_json TEXT DEFAULT '{}',
    is_active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL DEFAULT 'teacher_local',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details_json TEXT DEFAULT '{}',
    created_at TEXT NOT NULL
);
"""


@contextmanager
def get_conn(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = db_path or settings.db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def log_audit(conn: sqlite3.Connection, action: str, entity_type: str, entity_id: str, details: dict | None = None, actor: str = "teacher_local") -> None:
    conn.execute(
        """INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (new_id(), actor, action, entity_type, entity_id, json.dumps(details or {}), utc_now()),
    )


def _parse_assistant_lines(text: str) -> tuple[str, str, str]:
    def grab(label: str) -> str:
        marker = f"{label}:"
        if marker not in text:
            return ""
        tail = text.split(marker, 1)[1]
        for next_label in ("Suggested Band:", "Evidence:", "Gap:", "Next Step:"):
            if next_label != marker and next_label in tail:
                tail = tail.split(next_label, 1)[0]
        return tail.strip()

    return grab("Evidence"), grab("Gap"), grab("Next Step")


def _seed_jsonl(conn: sqlite3.Connection, path: Path, split: str) -> int:
    if not path.exists():
        return 0
    inserted = 0
    now = utc_now()
    with path.open("r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line:
                continue
            obj = json.loads(line)
            meta = obj.get("meta", {})
            user_text = obj["messages"][1]["content"]
            assistant_text = obj["messages"][2]["content"]
            student_work = (
                user_text.split("Student Work:", 1)[1].strip()
                if "Student Work:" in user_text
                else user_text.strip()
            )
            evidence, gap, next_step = _parse_assistant_lines(assistant_text)
            c_hash = hash_content(f"{meta.get('strand','')}|{student_work}")
            cur = conn.execute(
                """INSERT OR IGNORE INTO dataset_examples
                   (id, split, myp_year, criterion, strand, band, student_work, evidence, gap,
                    next_step, teacher_comment, topic, approved, content_hash, version_tag, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'seed-v1', ?)""",
                (
                    new_id(),
                    split,
                    int(meta.get("myp_year", 5)),
                    meta.get("criterion", "A"),
                    meta.get("strand", "A.i"),
                    meta.get("band", "1-2"),
                    student_work,
                    evidence,
                    gap,
                    next_step,
                    assistant_text,
                    meta.get("topic", ""),
                    c_hash,
                    now,
                ),
            )
            if cur.rowcount:
                inserted += 1
    return inserted


def init_db(db_path: Path | None = None) -> dict[str, int]:
    """Create tables and idempotently seed default config and starter dataset."""
    settings.ensure_dirs()
    with get_conn(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        now = utc_now()

        # Default config values
        defaults = {
            "ollama_url": settings.ollama_url,
            "chat_model": settings.chat_model,
            "embed_model": settings.embed_model,
        }
        for k, v in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)",
                (k, v, now),
            )

        # Default local school & teacher account
        school_id = "local-school-001"
        conn.execute(
            "INSERT OR IGNORE INTO schools (id, name, code, created_at) VALUES (?, ?, ?, ?)",
            (school_id, "Local Design Department", "LOCAL", now),
        )
        conn.execute(
            "INSERT OR IGNORE INTO users (id, school_id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("local-teacher-001", school_id, "teacher@local.ibdesign", "Local Design Teacher", "design_teacher", now),
        )
        conn.execute(
            """INSERT OR IGNORE INTO model_versions (id, name, base_model, dataset_version, is_active, created_at)
               VALUES (?, ?, ?, 'seed-v1', 1, ?)""",
            ("model-default", settings.chat_model, settings.chat_model, now),
        )

        # Seed starter train/calibration/val examples (only teacher-approved / curated)
        train_added = _seed_jsonl(conn, DATASET_DIR / "ib_design_feedback_train.jsonl", "train")
        holistic_added = _seed_jsonl(conn, DATASET_DIR / "ib_design_holistic_calibration.jsonl", "train")
        val_added = _seed_jsonl(conn, DATASET_DIR / "ib_design_feedback_val.jsonl", "val")

        # Ensure auth & full-report tables exist and seed local teacher login
        from backend.auth import ensure_auth_tables_and_seed
        from backend.report_engine import ensure_report_tables

        ensure_auth_tables_and_seed(conn)
        ensure_report_tables(conn)

        counts = {
            "dataset_train_seeded": train_added + holistic_added,
            "dataset_val_seeded": val_added,
            "dataset_total": conn.execute("SELECT COUNT(*) FROM dataset_examples").fetchone()[0],
            "kb_documents": conn.execute("SELECT COUNT(*) FROM kb_documents").fetchone()[0],
        }
        return counts


def get_config_dict(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM app_config").fetchall()
    cfg = {
        "ollama_url": settings.ollama_url,
        "chat_model": settings.chat_model,
        "embed_model": settings.embed_model,
    }
    for r in rows:
        cfg[r["key"]] = r["value"]
    return cfg


def set_config_value(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        """INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""",
        (key, value.strip(), utc_now()),
    )
