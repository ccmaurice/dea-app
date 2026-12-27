# IB DESIGN AI — Architecture & Server Migration Guide

## 1. System Overview
```text
Browser Frontend (app/)
   │  REST JSON / multipart uploads (fallback: offline local rubric mode)
   ▼
FastAPI Backend (backend/main.py)
   ├── ePortfolio Generator (backend/generator_engine.py) ──► DOCX / HTML / Print PDF
   ├── Document Processor (backend/doc_processor.py) ────────► PDF, DOCX, TXT, MD, Image meta
   ├── Local RAG Engine (backend/rag_engine.py) ─────────────► Ollama embeddings OR TF-IDF fallback
   ├── Assessment Engine (backend/assessment_engine.py) ─────► Evidence-first Criteria A–D (MYP Y1–Y5)
   ├── Local AI Engine (backend/ai_engine.py) ───────────────► Ollama (localhost:11434, qwen3:4b)
   └── Database Layer (backend/database.py) ─────────────────► SQLite locally | PostgreSQL+pgvector prod
```

## 2. Strict Independence Guarantees
- **Zero paid AI APIs:** `backend/ai_engine.py` contains no OpenAI, Gemini, or Anthropic SDKs or fallback URLs.
- **No fabricated evidence:** Generated ePortfolio templates separate `template_prompt`, `student_evidence`, and `teacher_note` clearly. Missing evidence triggers explicit review flags rather than invented praise.
- **Teacher approval required:** AI-suggested achievement levels are never auto-published as final grades and never auto-added to the training dataset. Every override and dataset promotion writes an `audit_logs` entry.
- **Knowledge Base ≠ Training Data:**
  - `knowledge-base/` documents power **RAG** (fast updates without retraining).
  - `dataset/*.jsonl` curated examples power **LoRA fine-tuning** (`training/finetune_unsloth.py`).

## 3. Core REST API Endpoints
| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | Backend health, DB counts, Ollama status, active model & embedding mode |
| `/api/models/config` | `GET/POST` | View or switch active Ollama model / endpoint / embedding model |
| `/api/rubric` | `GET` | MYP Years 1–5 criteria, strands, year-level expectations & descriptors |
| `/api/kb/documents` | `GET` | List indexed Knowledge Base documents |
| `/api/kb/upload` | `POST` | Upload PDF, DOCX, TXT, MD, or image reference into Knowledge Base |
| `/api/kb/search` | `POST` | Semantic / lexical RAG search with source citations |
| `/api/kb/reindex` | `POST` | Re-scan and index `knowledge-base/` directory |
| `/api/kb/documents/{id}` | `DELETE` | Remove a KB document and its chunks |
| `/api/extract` | `POST` | Extract text & metadata from uploaded student PDF/DOCX/TXT/Image |
| `/api/generate/eportfolio` | `POST` | Generate structured Criterion A–D template (never fabricates evidence) |
| `/api/generate/eportfolio/docx` | `POST` | Export structured ePortfolio template + content as `.docx` |
| `/api/assess` | `POST` | Evidence-first Criterion A–D assessment + RAG citations + teacher comment |
| `/api/assessments` | `GET` | Recent assessments & inference logs |
| `/api/assessments/{id}/override` | `POST` | Teacher review/override level + edited comment + audit log |
| `/api/dataset` | `GET/POST` | List/filter or add teacher-approved dataset records |
| `/api/dataset/{id}` | `DELETE` | Remove a curated dataset record |
| `/api/dataset/export` | `GET` | Export validated JSONL (`train`, `val`, `test`, or `all`) |
| `/api/admin/overview` | `GET` | Counts, active model, dataset stats, audit logs |

## 4. Moving From Local Windows → Own Server (PostgreSQL + pgvector)
1. Provision a Linux VPS / school server with Docker or PostgreSQL 15+ (`pgvector` extension enabled) and Ollama.
2. Apply [`database/postgres_pgvector_schema.sql`](../database/postgres_pgvector_schema.sql).
3. Pull models on the server (`ollama pull qwen3:4b` or `qwen3:8b`, plus `ollama pull nomic-embed-text`).
4. Run FastAPI behind HTTPS reverse proxy (Caddy/Nginx) with authentication enabled before exposing to students outside localhost.
5. Keep Ollama port `11434` bound to `127.0.0.1` only — never expose local model management publicly.
