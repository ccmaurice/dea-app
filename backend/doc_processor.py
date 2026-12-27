"""Document extraction and overlapping chunking for PDF, DOCX, TXT, MD, CSV, and images."""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any

SUPPORTED_TEXT_EXTS = {".txt", ".md", ".markdown", ".csv", ".json"}
SUPPORTED_DOC_EXTS = SUPPORTED_TEXT_EXTS | {".docx", ".pdf"}
SUPPORTED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}


def clean_whitespace(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_from_bytes(filename: str, raw: bytes) -> dict[str, Any]:
    """Extract readable text and honest metadata/visual limitations from uploaded bytes."""
    ext = Path(filename).suffix.lower()
    result: dict[str, Any] = {
        "filename": filename,
        "extension": ext,
        "text": "",
        "visual_notes": "",
        "warnings": [],
        "mime_type": "application/octet-stream",
    }

    if ext in SUPPORTED_TEXT_EXTS:
        result["mime_type"] = "text/markdown" if ext in {".md", ".markdown"} else "text/plain"
        result["text"] = clean_whitespace(raw.decode("utf-8", errors="replace"))
        return result

    if ext == ".docx":
        result["mime_type"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        try:
            from docx import Document  # python-docx
        except ImportError:
            result["warnings"].append("python-docx is not installed; cannot extract DOCX text.")
            return result
        doc = Document(io.BytesIO(raw))
        parts: list[str] = []
        for p in doc.paragraphs:
            if p.text.strip():
                parts.append(p.text.strip())
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                if any(cells):
                    parts.append(" | ".join(cells))
        if doc.inline_shapes:
            result["visual_notes"] = (
                f"DOCX contains {len(doc.inline_shapes)} embedded image(s)/shape(s). "
                "Text analyzer cannot inspect drawings/photos directly — teacher visual review required."
            )
        result["text"] = clean_whitespace("\n\n".join(parts))
        return result

    if ext == ".pdf":
        result["mime_type"] = "application/pdf"
        try:
            from pypdf import PdfReader
        except ImportError:
            result["warnings"].append(
                "pypdf is not installed yet. Install requirements.txt to enable PDF text extraction."
            )
            return result
        reader = PdfReader(io.BytesIO(raw))
        pages = []
        for i, page in enumerate(reader.pages, start=1):
            t = (page.extract_text() or "").strip()
            if t:
                pages.append(f"[Page {i}]\n{t}")
        text = clean_whitespace("\n\n".join(pages))
        result["text"] = text
        if not text:
            result["visual_notes"] = (
                f"PDF has {len(reader.pages)} page(s) with no extractable text (likely scanned images). "
                "Enable OCR/vision review or paste key annotations before assessing."
            )
            result["warnings"].append("No embedded text found in PDF (scanned or image-only PDF).")
        return result

    if ext in SUPPORTED_IMAGE_EXTS:
        result["mime_type"] = f"image/{ext.lstrip('.').replace('jpg', 'jpeg')}"
        try:
            from PIL import Image

            with Image.open(io.BytesIO(raw)) as img:
                result["visual_notes"] = (
                    f"Image file ({img.format}, {img.width}×{img.height} px). "
                    "Sketches, CAD annotations, and manufacturing photos require teacher inspection "
                    "or a local vision model (e.g., qwen2.5vl) — text-only checks cannot grade pixels."
                )
        except Exception:
            result["visual_notes"] = (
                "Image uploaded. Teacher visual inspection is required for sketches/photos."
            )
        result["warnings"].append("Image uploaded without OCR/vision text extraction.")
        return result

    result["warnings"].append(f"Unsupported file type '{ext}'. Use PDF, DOCX, TXT, MD, CSV, or PNG/JPG.")
    return result


def chunk_text(text: str, chunk_size: int = 900, overlap: int = 160) -> list[str]:
    """Split text cleanly along paragraph/sentence boundaries with overlap."""
    cleaned = clean_whitespace(text)
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    n = len(cleaned)
    while start < n:
        end = min(start + chunk_size, n)
        if end < n:
            # Prefer breaking on paragraph or sentence boundary
            para = cleaned.rfind("\n\n", start + chunk_size // 2, end)
            sent = cleaned.rfind(". ", start + chunk_size // 2, end)
            if para != -1:
                end = para
            elif sent != -1:
                end = sent + 1
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= n:
            break
        start = max(end - overlap, start + 1)
    return chunks
