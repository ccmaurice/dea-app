# Recommended Local Open-Weight Models (Windows 8–16 GB RAM)

No paid AI APIs are used anywhere in **IB DESIGN AI**. All models run locally via [Ollama](https://ollama.com/).

## Default Chat / Assessment Model (Apache 2.0)
```powershell
ollama pull qwen3:4b
```
- **Why:** Fits comfortably inside 8–16 GB system RAM on CPU (quantized ~2.5–3 GB), strong structured reasoning and instruction following, Apache 2.0 license.
- **Upgrade option (16–32 GB RAM or GPU):**
  ```powershell
  ollama pull qwen3:8b
  ```
- **Fallback compact option (8 GB RAM):**
  ```powershell
  ollama pull qwen2.5:3b
  ```

## Local Embedding Model for Semantic RAG
```powershell
ollama pull nomic-embed-text
```
- **Why:** Fast, tiny (~274 MB), 768-dim embeddings stored locally in SQLite (or pgvector in production).
- **Automatic Fallback:** If `nomic-embed-text` is not yet pulled, the RAG engine automatically switches to built-in pure-Python **TF-IDF cosine similarity** so document retrieval still works offline with zero extra installs.

## Allowing Browser Access (PowerShell)
```powershell
$env:OLLAMA_ORIGINS="http://127.0.0.1:8000,http://localhost:8000"
ollama serve
```
*(When using the FastAPI backend via `start_platform.py`, all Ollama calls happen server-side from Python — so browser CORS isn't even required!)*
