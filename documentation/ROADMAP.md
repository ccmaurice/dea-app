# IB DESIGN AI — Implementation Roadmap

- [x] **Phase 0 — Local Prototype & Balanced Seed Dataset**
  - Static local-first ePortfolio studio (`app/`), 64 balanced training examples (`16 strands × 4 bands`), 8 held-out validation examples, validator, CSV importer, and Unsloth QLoRA scripts.
- [x] **Phase 1 — Local AI Configuration & Model Management**
  - Configured for Windows 8–16 GB RAM (`qwen3:4b` default, `nomic-embed-text` optional embeddings, inference logs, live status endpoint, zero paid APIs).
- [x] **Phase 2 — Educational Knowledge Base & Local RAG**
  - Auto-indexed `knowledge-base/` organized by Criteria A–D, rubrics, exemplars, and feedback standards; PDF/DOCX/TXT/MD upload + chunking + source citations; Ollama vector search with automatic TF-IDF fallback.
- [x] **Phase 3 — Intelligent MYP Years 1–5 ePortfolio Generator**
  - Configurable MYP Year (1–5), project title, brief, theme, global context, criteria selection, structured templates, strict separation of suggested prompts vs student evidence, and `.docx` + Print/PDF export.
- [x] **Phase 4 — Evidence-First Assessment Engine**
  - Evaluates student uploads/drafts against active MYP year + strand descriptors + retrieved KB chunks; reports evidence, strengths, missing evidence, weaknesses, suggested level, justification, improvements, and confidence limits; teacher override with audit logs.
- [x] **Phase 5 — Teacher Comment Generator**
  - Generates natural student-directed feedback in `short`, `detailed`, or `moderation` styles; editable and saveable per assessment.
- [x] **Phase 6 — Dataset Centre & Fine-Tuning Pipeline**
  - Teacher-approved-only dataset storage with deduplication, split management (`train`/`val`/`test`), JSONL export, validator matrix, and Unsloth QLoRA + Ollama Modelfile + eval script.
- [x] **Phase 7 — Unified Studio UI & Admin Overview**
  - Upgraded `app/` with tabs for **ePortfolio**, **Generator**, **Knowledge Base**, **Dataset**, **Admin**, and **Print / PDF**, plus seamless offline fallback.
- [ ] **Phase 8 — Production Hardening (Before Multi-School Hosting)**
  - Add password authentication / session JWTs, migrate SQLite → `database/postgres_pgvector_schema.sql`, attach OCR (Tesseract) / vision model (`qwen2.5vl` or `gemma3`) for scanned sketches & photos, and benchmark fine-tuned `ib-design-coach` on 300–1,000+ real teacher-approved examples.
