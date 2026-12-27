"""Central configuration for IB DESIGN AI (100% local / self-hosted, zero paid APIs)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
APP_DIR = ROOT_DIR / "app"
DATASET_DIR = ROOT_DIR / "dataset"
KB_DIR = ROOT_DIR / "knowledge-base"
DB_DIR = ROOT_DIR / "database"
STORAGE_DIR = ROOT_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"

# MYP Year-level command-term scaling (configurable expectations)
MYP_YEAR_PROFILES: dict[str, dict] = {
    "1": {
        "year": 1,
        "label": "MYP Year 1 (Grade 6)",
        "rigor": "Foundational",
        "commandPrefix": "State, list, and outline",
        "expectation": "Short, clearly structured responses supported by teacher checklists and simple labeled sketches.",
        "minWordsTarget": 25,
    },
    "2": {
        "year": 2,
        "label": "MYP Year 2 (Grade 7)",
        "rigor": "Emerging",
        "commandPrefix": "Outline and describe",
        "expectation": "Clear problem identification, basic primary/secondary notes, simple measurable requirements, and honest reflection.",
        "minWordsTarget": 35,
    },
    "3": {
        "year": 3,
        "label": "MYP Year 3 (Grade 8)",
        "rigor": "Developing",
        "commandPrefix": "Describe and explain",
        "expectation": "Organized research priorities, product comparisons, mostly measurable specs, planned-vs-actual tracking, and data-backed testing.",
        "minWordsTarget": 50,
    },
    "4": {
        "year": 4,
        "label": "MYP Year 4 (Grade 9)",
        "rigor": "Intermediate",
        "commandPrefix": "Explain and analyse",
        "expectation": "Evidence-backed reasoning across Criteria A–D with quantified targets, technical documentation, and justified changes.",
        "minWordsTarget": 65,
    },
    "5": {
        "year": 5,
        "label": "MYP Year 5 (Grade 10 / ePortfolio)",
        "rigor": "Proficient / ePortfolio Standard",
        "commandPrefix": "Explain, justify, and critically evaluate",
        "expectation": "Independent synthesis, compelling client evidence, repeatable data-generating tests, and balanced critical evaluation.",
        "minWordsTarget": 80,
    },
}


@dataclass
class Settings:
    ollama_url: str = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
    chat_model: str = os.environ.get("OLLAMA_CHAT_MODEL", "qwen3:4b")
    embed_model: str = os.environ.get("OLLAMA_EMBED_MODEL", "nomic-embed-text")
    db_path: Path = Path(os.environ.get("IB_DESIGN_DB_PATH", str(DB_DIR / "ib_design_ai.db")))
    host: str = os.environ.get("IB_DESIGN_HOST", "127.0.0.1")
    port: int = int(os.environ.get("IB_DESIGN_PORT", "8000"))
    max_upload_mb: int = int(os.environ.get("IB_DESIGN_MAX_UPLOAD_MB", "15"))

    def ensure_dirs(self) -> None:
        DB_DIR.mkdir(parents=True, exist_ok=True)
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        KB_DIR.mkdir(parents=True, exist_ok=True)


settings = Settings()
