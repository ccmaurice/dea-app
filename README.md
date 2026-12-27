<p align="center">
  <img src="app/assets/logo-full.svg" alt="DEA App by CcMaurice" width="420" />
</p>

# DEA App — Design ePortfolio Assessment App by CcMaurice

A **100% local-first, zero-paid-API** IB MYP Design (Years 1–5, Criteria A–D) platform built around:
- **Local open-weight AI via Ollama** (default: `qwen3:4b` for Windows 8–16 GB RAM; optional `nomic-embed-text` for vector RAG)
- **Educational Knowledge Base & RAG** (`knowledge-base/` → PDF, DOCX, TXT, MD chunking + citations, with automatic TF-IDF fallback)
- **Evidence-first assessment & teacher comment engine** (`short`, `detailed`, `moderation` styles + teacher override audit trail)
- **Intelligent ePortfolio Generator** (MYP Years 1–5 templates + `.docx` and Print/PDF export — never fabricates student evidence)
- **Curated Dataset Centre & LoRA Training Pipeline** (64 balanced starter train + 8 validation examples, strict teacher-approved-only promotion, Unsloth QLoRA `.gguf` export)
- **Local SQLite → Production PostgreSQL/pgvector path**

---

## Project Structure

```text
myibdesignapp/
├── start_platform.py                  # Full FastAPI platform launcher (recommended)
├── start_app.py                       # Zero-install static offline fallback launcher
├── requirements.txt                   # Backend Python dependencies
├── backend/                           # FastAPI API, SQLite DB, RAG, Doc Extractor, Assessment, DOCX Generator
├── database/
│   └── postgres_pgvector_schema.sql   # Production PostgreSQL + pgvector migration schema
├── knowledge-base/                    # Auto-indexed MYP Design guidance docs (Criteria A–D, rubrics, feedback)
├── ai-engine/models/README.md         # Recommended checkpoints for 8–16 GB RAM
├── documentation/
│   ├── ARCHITECTURE.md                # System design, API map, server migration guide
│   └── ROADMAP.md                     # Phase 0–8 completion tracker
├── app/                               # Unified frontend (ePortfolio, Generator, KB/RAG, Dataset, Admin, Print/PDF)
├── dataset/                           # 64 balanced train + 8 val JSONL + validator + CSV importer
├── scripts/sync_app_data.py           # Syncs dataset/ JSONL + rubric into app/data.js
└── training/                          # Unsloth QLoRA script, Ollama Modelfile, evaluator, Colab guide
```

---

## Quick Start (Windows PowerShell)

### 1. Create virtual environment & install backend deps
```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
```

### 2. Pull recommended local AI models in Ollama (8–16 GB RAM)
```powershell
ollama pull qwen3:4b
ollama pull nomic-embed-text
```

### 3. Launch the full platform
```powershell
.venv\Scripts\python.exe start_platform.py
```
Open **http://127.0.0.1:8000** — you'll have the ePortfolio editor, PDF/DOCX/image extraction, ePortfolio Generator + DOCX export, Knowledge Base / RAG search, Dataset Centre, Admin/Model Manager, and Print/PDF view all in one place.

*(Zero-install fallback: `python start_app.py` still runs the standalone offline rubric prototype.)*

---

## Independent Fine-Tuning Loop
1. Assess work & approve/edit teacher feedback inside **IB DESIGN AI** (with **Strip student/client names** checked).
2. Click **+ Save Approved to Dataset** (or import CSV via `dataset/add_example.py`).
3. Export JSONL from the **Dataset** tab and validate via `python dataset/validate_dataset.py`.
4. Once you reach **100–300+ verified examples**, follow [`training/train_colab_guide.md`](training/train_colab_guide.md) to fine-tune `qwen3:4b` or `qwen2.5:3b` into your own offline `.gguf` model.
5. Benchmark base vs fine-tuned models with `training/eval_model.py` and switch models live in the **Admin** tab.
