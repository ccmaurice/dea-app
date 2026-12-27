"""Local Knowledge Base Indexing & RAG Retrieval Engine.

Supports:
  1. Local Ollama embeddings (e.g., `nomic-embed-text`) stored in SQLite (or pgvector in prod).
  2. Automatic pure-Python TF-IDF cosine similarity fallback when no embedding model is running.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
from collections import Counter
from pathlib import Path
from typing import Any

from backend.config import KB_DIR
from backend.database import get_config_dict, log_audit, new_id, utc_now
from backend.doc_processor import SUPPORTED_DOC_EXTS, chunk_text, extract_from_bytes

TOKEN_RE = re.compile(r"[a-z0-9]{2,}")
STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have",
    "has", "had", "not", "but", "you", "your", "can", "will", "should", "they", "their",
    "them", "into", "about", "what", "when", "where", "which", "while", "more", "most",
    "some", "such", "than", "then", "also", "been", "being", "use", "using", "used",
}


def tokenize(text: str) -> list[str]:
    return [t for t in TOKEN_RE.findall((text or "").lower()) if t not in STOPWORDS]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def _try_ollama_embed(endpoint: str, embed_model: str, texts: list[str]) -> list[list[float]] | None:
    """Best-effort local Ollama embedding call; returns None cleanly if unavailable."""
    if not texts or not embed_model:
        return None
    import urllib.request

    url = endpoint.rstrip("/") + "/api/embed"
    payload = json.dumps({"model": embed_model, "input": texts}).encode("utf-8")
    req = urllib.request.Request(
        url, data=payload, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            embs = data.get("embeddings")
            if isinstance(embs, list) and len(embs) == len(texts):
                return embs
    except Exception:
        return None
    return None


def _infer_meta_from_path(rel_path: Path) -> tuple[str, str]:
    folder = rel_path.parts[0].lower() if len(rel_path.parts) > 1 else "general"
    crit = "all"
    for c in ("a", "b", "c", "d"):
        if folder == f"criterion-{c}" or f"criterion_{c}" in rel_path.name.lower():
            crit = c.upper()
            break
    return folder, crit


def index_document_bytes(
    conn: sqlite3.Connection,
    title: str,
    filename: str,
    raw: bytes,
    category: str = "general",
    criterion: str = "all",
    myp_year: str = "all",
    source_path: str = "",
    allow_embeddings: bool = True,
) -> dict[str, Any]:
    sha = hashlib.sha256(raw).hexdigest()
    existing = conn.execute("SELECT id, title, chunk_count FROM kb_documents WHERE sha256 = ?", (sha,)).fetchone()
    if existing:
        return {
            "status": "skipped_duplicate",
            "id": existing["id"],
            "title": existing["title"],
            "chunk_count": existing["chunk_count"],
        }

    extracted = extract_from_bytes(filename, raw)
    text = extracted["text"] or extracted["visual_notes"]
    chunks = chunk_text(text)
    if not chunks:
        return {
            "status": "empty",
            "title": title,
            "warnings": extracted["warnings"] or ["No readable text extracted from file."],
        }

    cfg = get_config_dict(conn)
    embeddings = _try_ollama_embed(cfg["ollama_url"], cfg["embed_model"], chunks) if allow_embeddings else None
    embed_mode = "ollama_vector" if embeddings else "tfidf_lexical"

    doc_id = new_id()
    now = utc_now()
    conn.execute(
        """INSERT INTO kb_documents
           (id, title, source_path, category, myp_year, criterion, mime_type, sha256, chunk_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (doc_id, title, source_path or filename, category, str(myp_year), criterion.upper() if criterion != "all" else "all", extracted["mime_type"], sha, len(chunks), now),
    )

    for idx, piece in enumerate(chunks):
        emb_json = json.dumps(embeddings[idx]) if embeddings else None
        conn.execute(
            """INSERT INTO kb_chunks (id, document_id, chunk_index, content, metadata, embedding_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                new_id(),
                doc_id,
                idx,
                piece,
                json.dumps({"category": category, "criterion": criterion, "myp_year": str(myp_year)}),
                emb_json,
                now,
            ),
        )

    log_audit(conn, "kb_index_document", "kb_document", doc_id, {"title": title, "chunks": len(chunks), "mode": embed_mode})
    return {
        "status": "indexed",
        "id": doc_id,
        "title": title,
        "chunk_count": len(chunks),
        "embedding_mode": embed_mode,
        "warnings": extracted["warnings"],
    }


def index_knowledge_base_folder(conn: sqlite3.Connection, kb_dir: Path | None = None) -> dict[str, Any]:
    root = kb_dir or KB_DIR
    indexed = 0
    skipped = 0
    results = []
    if not root.exists():
        return {"indexed": 0, "skipped": 0, "results": []}

    # Probe Ollama embeddings once so offline startup is instant instead of timing out per file
    cfg = get_config_dict(conn)
    embed_online = _try_ollama_embed(cfg["ollama_url"], cfg["embed_model"], ["ping"]) is not None

    for file_path in sorted(root.rglob("*")):
        if not file_path.is_file() or file_path.suffix.lower() not in SUPPORTED_DOC_EXTS:
            continue
        rel = file_path.relative_to(root)
        category, criterion = _infer_meta_from_path(rel)
        title = file_path.stem.replace("_", " ").replace("-", " ").title()
        res = index_document_bytes(
            conn=conn,
            title=title,
            filename=file_path.name,
            raw=file_path.read_bytes(),
            category=category,
            criterion=criterion,
            myp_year="all",
            source_path=str(rel).replace("\\", "/"),
            allow_embeddings=embed_online,
        )
        results.append(res)
        if res["status"] == "indexed":
            indexed += 1
        else:
            skipped += 1
    return {"indexed": indexed, "skipped": skipped, "results": results}


def search_kb(
    conn: sqlite3.Connection,
    query: str,
    criterion: str | None = None,
    myp_year: str | int | None = None,
    top_k: int = 4,
) -> dict[str, Any]:
    rows = conn.execute(
        """SELECT c.id, c.document_id, c.chunk_index, c.content, c.embedding_json,
                  d.title, d.source_path, d.category, d.criterion, d.myp_year
           FROM kb_chunks c
           JOIN kb_documents d ON d.id = c.document_id"""
    ).fetchall()
    if not rows:
        return {"mode": "empty", "results": []}

    crit_norm = (criterion or "").strip().upper()
    year_norm = str(myp_year).strip() if myp_year not in (None, "", "all") else ""

    # Try semantic vector search if chunks have embeddings and Ollama responds
    cfg = get_config_dict(conn)
    has_vectors = any(r["embedding_json"] for r in rows)
    q_vec = None
    if has_vectors:
        q_res = _try_ollama_embed(cfg["ollama_url"], cfg["embed_model"], [query])
        if q_res:
            q_vec = q_res[0]

    scored: list[tuple[float, sqlite3.Row]] = []
    if q_vec:
        mode = "ollama_vector"
        for r in rows:
            if not r["embedding_json"]:
                continue
            sim = cosine_similarity(q_vec, json.loads(r["embedding_json"]))
            if crit_norm and r["criterion"] == crit_norm:
                sim += 0.15
            if year_norm and (r["myp_year"] == year_norm or r["myp_year"] == "all"):
                sim += 0.05
            scored.append((sim, r))
    else:
        mode = "tfidf_lexical"
        doc_tokens = [tokenize(r["content"] + " " + r["title"] + " " + r["category"]) for r in rows]
        df: Counter[str] = Counter()
        for toks in doc_tokens:
            for term in set(toks):
                df[term] += 1
        n_docs = len(rows)
        q_toks = tokenize(query)
        q_tf = Counter(q_toks)
        q_weights = {t: (1 + math.log(c)) * math.log((n_docs + 1) / (df[t] + 1)) for t, c in q_tf.items()}
        q_norm = math.sqrt(sum(v * v for v in q_weights.values())) or 1.0

        for r, toks in zip(rows, doc_tokens):
            tf = Counter(toks)
            dot = 0.0
            d_sq = 0.0
            for t, c in tf.items():
                w = (1 + math.log(c)) * math.log((n_docs + 1) / (df[t] + 1))
                d_sq += w * w
                if t in q_weights:
                    dot += w * q_weights[t]
            sim = dot / ((math.sqrt(d_sq) or 1.0) * q_norm)
            if crit_norm and r["criterion"] == crit_norm:
                sim += 0.25
            if crit_norm and r["category"] in ("teacher-feedback", "assessment-rubrics", "exemplars"):
                sim += 0.08
            if year_norm and (r["myp_year"] == year_norm or r["myp_year"] == "all"):
                sim += 0.05
            if sim > 0.02:
                scored.append((sim, r))

    scored.sort(key=lambda item: item[0], reverse=True)
    out = []
    for score, r in scored[:top_k]:
        out.append(
            {
                "chunk_id": r["id"],
                "document_id": r["document_id"],
                "title": r["title"],
                "source_path": r["source_path"],
                "category": r["category"],
                "criterion": r["criterion"],
                "myp_year": r["myp_year"],
                "score": round(float(score), 3),
                "snippet": r["content"][:500] + ("…" if len(r["content"]) > 500 else ""),
            }
        )
    return {"mode": mode, "results": out}
