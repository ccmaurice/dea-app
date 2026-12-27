"""Launch the full IB DESIGN AI platform (FastAPI + RAG + SQLite + Local Ollama + Frontend).

Usage:
    .venv\\Scripts\\python.exe start_platform.py
    # Or if installed in your active environment:
    python start_platform.py
"""

from __future__ import annotations

import webbrowser

from backend.config import settings


def main() -> int:
    try:
        import uvicorn
    except ImportError:
        print("FastAPI/uvicorn not installed in this Python environment yet.")
        print("Run these commands first:")
        print("  python -m venv .venv")
        print("  .venv\\Scripts\\pip install -r requirements.txt")
        print("  .venv\\Scripts\\python start_platform.py")
        print("\nOr launch the zero-install offline prototype with: python start_app.py")
        return 1

    url = f"http://{settings.host}:{settings.port}"
    print(f"IB DESIGN AI Platform starting at {url}")
    print(f"Default local model: {settings.chat_model} (Ollama at {settings.ollama_url})")
    print("Zero paid AI APIs configured.")
    webbrowser.open(url)
    uvicorn.run("backend.main:app", host=settings.host, port=settings.port, reload=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
