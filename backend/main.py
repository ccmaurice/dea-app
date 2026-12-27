"""IB DESIGN AI — Local-First FastAPI Backend & Unified Web Server.

Start via:
    python start_platform.py
"""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.ai_engine import get_ollama_status
from backend.assessment_engine import load_rubric, run_assessment
from backend.auth import change_password, get_session_user, login_user, logout_token
from backend.config import APP_DIR, MYP_YEAR_PROFILES, settings
from backend.database import (
    get_config_dict,
    get_conn,
    hash_content,
    init_db,
    log_audit,
    new_id,
    set_config_value,
    utc_now,
)
from backend.doc_processor import extract_from_bytes
from backend.generator_engine import export_template_docx, generate_eportfolio_template
from backend.rag_engine import index_document_bytes, index_knowledge_base_folder, search_kb
from backend.report_engine import assess_full_eportfolio, ensure_report_tables, export_report_docx, get_report


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with get_conn() as conn:
        index_knowledge_base_folder(conn)
    yield


app = FastAPI(
    title="IB DESIGN AI",
    description="Independent local-first IB MYP Design ePortfolio Generator, RAG Assessment & Dataset Platform.",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_cache(request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.endswith((".html", ".js", ".css")):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
    return response


# --- Request Models ---
class ModelConfigUpdate(BaseModel):
    ollama_url: str | None = None
    chat_model: str | None = None
    embed_model: str | None = None


class KBSearchRequest(BaseModel):
    query: str = Field(min_length=2)
    criterion: str | None = None
    myp_year: str | int | None = None
    top_k: int = Field(default=4, ge=1, le=12)


class GeneratePortfolioRequest(BaseModel):
    title: str
    myp_year: int = Field(default=5, ge=1, le=5)
    theme: str = ""
    global_context: str = ""
    design_brief: str = ""
    client_audience: str = ""
    criteria_ids: list[str] = Field(default_factory=lambda: ["A", "B", "C", "D"])
    learning_objectives: list[str] = Field(default_factory=list)
    success_criteria: list[str] = Field(default_factory=list)
    student_entries: dict[str, str] = Field(default_factory=dict)


class AssessRequest(BaseModel):
    criterion: str
    strand: str = ""
    student_text: str = ""
    myp_year: int = Field(default=5, ge=1, le=5)
    mode: str = Field(default="auto", pattern="^(auto|ollama|offline)$")
    comment_style: str = Field(default="detailed", pattern="^(short|detailed|moderation|table|managebac|report17)$")
    source_filename: str = ""
    visual_notes: str = ""
    model_override: str | None = None


class OverrideRequest(BaseModel):
    teacher_override_level: str
    teacher_comment: str
    approve: bool = True


class DatasetCreateRequest(BaseModel):
    split: str = Field(default="train", pattern="^(train|val|test)$")
    myp_year: int = Field(default=5, ge=1, le=5)
    criterion: str
    strand: str
    band: str
    student_work: str
    evidence: str
    gap: str
    next_step: str
    topic: str = ""
    approved: bool = True


class LoginRequest(BaseModel):
    email: str
    password: str


class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str


class ReportCriterionOverride(BaseModel):
    override_level: int = Field(ge=0, le=8)
    comment: str


class ReportOverrideRequest(BaseModel):
    executive_summary: str
    criteria: dict[str, ReportCriterionOverride]
    approve: bool = True


# --- Local Teacher Auth ---
@app.post("/api/auth/login")
def api_login(payload: LoginRequest) -> dict[str, Any]:
    with get_conn() as conn:
        session = login_user(conn, payload.email, payload.password)
        if not session:
            raise HTTPException(401, "Invalid email or password.")
        log_audit(conn, "login", "user", session["user"]["id"], {"email": session["user"]["email"]}, actor=session["user"]["email"])
        return session


@app.get("/api/auth/me")
def api_auth_me(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    token = authorization.replace("Bearer ", "").strip() if authorization else ""
    with get_conn() as conn:
        user = get_session_user(conn, token)
    if not user:
        raise HTTPException(401, "Not signed in.")
    return {"user": user}


@app.post("/api/auth/logout")
def api_logout(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    token = authorization.replace("Bearer ", "").strip() if authorization else ""
    if token:
        with get_conn() as conn:
            logout_token(conn, token)
    return {"logged_out": True}


@app.post("/api/auth/change-password")
def api_change_password(payload: PasswordChangeRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    token = authorization.replace("Bearer ", "").strip() if authorization else ""
    with get_conn() as conn:
        user = get_session_user(conn, token)
        if not user:
            raise HTTPException(401, "Sign in first.")
        ok, msg = change_password(conn, user["id"], payload.current_password, payload.new_password)
        if not ok:
            raise HTTPException(400, msg)
        log_audit(conn, "change_password", "user", user["id"], actor=user["email"])
    return {"message": msg}


# --- Full ePortfolio Upload & Assessment Report ---
@app.post("/api/assess/full-eportfolio")
async def api_assess_full_eportfolio(
    file: UploadFile = File(...),
    myp_year: int = Form(5),
    mode: str = Form("auto"),
    comment_style: str = Form("detailed"),
    model_override: str = Form(""),
) -> dict[str, Any]:
    raw = await file.read()
    if len(raw) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    with get_conn() as conn:
        try:
            return assess_full_eportfolio(
                conn=conn,
                filename=file.filename or "eportfolio.pdf",
                raw=raw,
                myp_year=max(1, min(5, int(myp_year))),
                mode=mode if mode in ("auto", "ollama", "offline") else "auto",
                comment_style=comment_style if comment_style in ("short", "detailed", "moderation", "table", "managebac", "report17") else "detailed",
                model_override=model_override.strip() or None,
            )
        except ConnectionError as exc:
            raise HTTPException(503, str(exc)) from exc


@app.get("/api/reports")
def api_list_reports(limit: int = Query(default=25, ge=1, le=100)) -> dict[str, Any]:
    with get_conn() as conn:
        ensure_report_tables(conn)
        rows = conn.execute(
            """SELECT id, filename, myp_year, page_count, page_limit_ok, total_level, max_total,
                      engine_mode, model_name, teacher_approved, created_at
               FROM assessment_reports ORDER BY created_at DESC LIMIT ?""",
            (limit,),
        ).fetchall()
    return {"reports": [dict(r) for r in rows]}


@app.get("/api/reports/{report_id}")
def api_get_report(report_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        rep = get_report(conn, report_id)
    if not rep:
        raise HTTPException(404, "Assessment report not found.")
    return rep


@app.post("/api/reports/{report_id}/override")
def api_override_report(report_id: str, payload: ReportOverrideRequest) -> dict[str, Any]:
    with get_conn() as conn:
        rep = get_report(conn, report_id)
        if not rep:
            raise HTTPException(404, "Assessment report not found.")
        criteria = rep["criteria"]
        total = 0
        for cid in ("A", "B", "C", "D"):
            if cid in payload.criteria and cid in criteria:
                criteria[cid]["override_level"] = payload.criteria[cid].override_level
                criteria[cid]["comment"] = payload.criteria[cid].comment.strip()
            lvl = criteria[cid]["override_level"] if criteria[cid].get("override_level") is not None else criteria[cid]["suggested_level"]
            total += int(lvl)
        conn.execute(
            """UPDATE assessment_reports
               SET criteria_json = ?, executive_summary = ?, total_level = ?,
                   teacher_approved = ?, reviewed_at = ?
               WHERE id = ?""",
            (json.dumps(criteria), payload.executive_summary.strip(), total, 1 if payload.approve else 0, utc_now(), report_id),
        )
        log_audit(conn, "override_assessment_report", "assessment_report", report_id, {"total": total, "approved": payload.approve})
        return get_report(conn, report_id) or {}


@app.get("/api/reports/{report_id}/docx")
def api_export_report_docx(report_id: str) -> Response:
    with get_conn() as conn:
        rep = get_report(conn, report_id)
    if not rep:
        raise HTTPException(404, "Assessment report not found.")
    content = export_report_docx(rep)
    safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in Path(rep["filename"]).stem).strip("-")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{safe or "ib-design"}-assessment-report.docx"'},
    )


# --- Endpoints ---
@app.get("/api/health")
def api_health() -> dict[str, Any]:
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        kb_docs = conn.execute("SELECT COUNT(*) FROM kb_documents").fetchone()[0]
        kb_chunks = conn.execute("SELECT COUNT(*) FROM kb_chunks").fetchone()[0]
        ds_count = conn.execute("SELECT COUNT(*) FROM dataset_examples").fetchone()[0]
        assess_count = conn.execute("SELECT COUNT(*) FROM ai_assessments").fetchone()[0]
    ollama = get_ollama_status(cfg["ollama_url"])
    return {
        "status": "ok",
        "paid_ai_apis": False,
        "config": cfg,
        "ollama": ollama,
        "counts": {
            "kb_documents": kb_docs,
            "kb_chunks": kb_chunks,
            "dataset_examples": ds_count,
            "assessments": assess_count,
        },
    }


@app.get("/api/models/config")
def api_get_model_config() -> dict[str, Any]:
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        logs = [dict(r) for r in conn.execute("SELECT * FROM inference_logs ORDER BY created_at DESC LIMIT 20").fetchall()]
    return {"config": cfg, "ollama": get_ollama_status(cfg["ollama_url"]), "recent_logs": logs}


@app.post("/api/models/config")
def api_update_model_config(payload: ModelConfigUpdate) -> dict[str, Any]:
    with get_conn() as conn:
        if payload.ollama_url is not None:
            url = payload.ollama_url.strip().rstrip("/")
            if not (url.startswith("http://") or url.startswith("https://")):
                raise HTTPException(400, "Ollama URL must start with http:// or https://")
            set_config_value(conn, "ollama_url", url)
        if payload.chat_model is not None and payload.chat_model.strip():
            set_config_value(conn, "chat_model", payload.chat_model.strip())
        if payload.embed_model is not None:
            set_config_value(conn, "embed_model", payload.embed_model.strip())
        cfg = get_config_dict(conn)
        log_audit(conn, "update_model_config", "app_config", "ollama", cfg)
    return {"config": cfg, "ollama": get_ollama_status(cfg["ollama_url"])}


@app.get("/api/rubric")
def api_rubric() -> dict[str, Any]:
    rubric = load_rubric()
    rubric["myp_years"] = MYP_YEAR_PROFILES
    return rubric


# --- Knowledge Base & RAG ---
@app.get("/api/kb/documents")
def api_kb_list() -> dict[str, Any]:
    with get_conn() as conn:
        docs = [dict(r) for r in conn.execute("SELECT * FROM kb_documents ORDER BY category, title").fetchall()]
    return {"documents": docs}


@app.post("/api/kb/upload")
async def api_kb_upload(
    file: UploadFile = File(...),
    title: str = Form(""),
    category: str = Form("general"),
    criterion: str = Form("all"),
    myp_year: str = Form("all"),
) -> dict[str, Any]:
    raw = await file.read()
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if len(raw) > max_bytes:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    doc_title = title.strip() or (file.filename or "Uploaded document").rsplit(".", 1)[0]
    with get_conn() as conn:
        res = index_document_bytes(
            conn=conn,
            title=doc_title,
            filename=file.filename or "upload.txt",
            raw=raw,
            category=category.strip() or "general",
            criterion=criterion.strip() or "all",
            myp_year=myp_year.strip() or "all",
        )
    return res


@app.post("/api/kb/reindex")
def api_kb_reindex() -> dict[str, Any]:
    with get_conn() as conn:
        return index_knowledge_base_folder(conn)


@app.post("/api/kb/search")
def api_kb_search(payload: KBSearchRequest) -> dict[str, Any]:
    with get_conn() as conn:
        return search_kb(conn, payload.query, payload.criterion, payload.myp_year, payload.top_k)


@app.delete("/api/kb/documents/{doc_id}")
def api_kb_delete(doc_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM kb_documents WHERE id = ?", (doc_id,))
        if not cur.rowcount:
            raise HTTPException(404, "Document not found.")
        log_audit(conn, "kb_delete_document", "kb_document", doc_id)
    return {"deleted": doc_id}


# --- Student File Extraction ---
@app.post("/api/extract")
async def api_extract_file(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await file.read()
    if len(raw) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit.")
    return extract_from_bytes(file.filename or "upload.txt", raw)


# --- ePortfolio Generator ---
@app.post("/api/generate/eportfolio")
def api_generate_eportfolio(payload: GeneratePortfolioRequest) -> dict[str, Any]:
    return generate_eportfolio_template(
        title=payload.title,
        myp_year=payload.myp_year,
        theme=payload.theme,
        global_context=payload.global_context,
        design_brief=payload.design_brief,
        client_audience=payload.client_audience,
        criteria_ids=payload.criteria_ids,
        learning_objectives=payload.learning_objectives,
        success_criteria=payload.success_criteria,
    )


@app.post("/api/generate/eportfolio/docx")
def api_generate_eportfolio_docx(payload: GeneratePortfolioRequest) -> Response:
    tpl = generate_eportfolio_template(
        title=payload.title,
        myp_year=payload.myp_year,
        theme=payload.theme,
        global_context=payload.global_context,
        design_brief=payload.design_brief,
        client_audience=payload.client_audience,
        criteria_ids=payload.criteria_ids,
        learning_objectives=payload.learning_objectives,
        success_criteria=payload.success_criteria,
    )
    try:
        content = export_template_docx(tpl, payload.student_entries)
    except ImportError as exc:
        raise HTTPException(500, "python-docx is required for DOCX export. Install requirements.txt.") from exc
    safe_name = "".join(c if c.isalnum() or c in "-_" else "-" for c in (payload.title or "myp-eportfolio")).strip("-")
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{safe_name or "myp-eportfolio"}.docx"'},
    )


# --- Assessment & Teacher Override ---
@app.post("/api/assess")
def api_assess(payload: AssessRequest) -> dict[str, Any]:
    with get_conn() as conn:
        try:
            return run_assessment(
                conn=conn,
                criterion_id=payload.criterion,
                strand_id=payload.strand,
                student_text=payload.student_text,
                myp_year=payload.myp_year,
                mode=payload.mode,
                comment_style=payload.comment_style,
                source_filename=payload.source_filename,
                visual_notes=payload.visual_notes,
                model_override=payload.model_override,
            )
        except ConnectionError as exc:
            raise HTTPException(503, str(exc)) from exc
        except Exception as exc:
            raise HTTPException(500, str(exc)) from exc


@app.get("/api/assessments")
def api_list_assessments(limit: int = Query(default=25, ge=1, le=200)) -> dict[str, Any]:
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT a.id, a.model_name, a.engine_mode, a.suggested_level, a.teacher_override_level,
                      a.teacher_approved, a.comment_style, a.teacher_comment, a.created_at,
                      s.criterion, s.strand, s.myp_year, s.source_filename
               FROM ai_assessments a
               JOIN student_submissions s ON s.id = a.submission_id
               ORDER BY a.created_at DESC LIMIT ?""",
            (limit,),
        ).fetchall()
    return {"assessments": [dict(r) for r in rows]}


@app.post("/api/assessments/{assessment_id}/override")
def api_override_assessment(assessment_id: str, payload: OverrideRequest) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM ai_assessments WHERE id = ?", (assessment_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Assessment not found.")
        conn.execute(
            """UPDATE ai_assessments
               SET teacher_override_level = ?, teacher_comment = ?, teacher_approved = ?, reviewed_at = ?
               WHERE id = ?""",
            (payload.teacher_override_level, payload.teacher_comment, 1 if payload.approve else 0, utc_now(), assessment_id),
        )
        log_audit(
            conn,
            "teacher_override",
            "ai_assessment",
            assessment_id,
            {"override_level": payload.teacher_override_level, "approved": payload.approve},
        )
    return {"updated": assessment_id, "approved": payload.approve}


# --- Curated Training Dataset Manager ---
@app.get("/api/dataset")
def api_list_dataset(
    criterion: str = "",
    band: str = "",
    split: str = "",
    limit: int = Query(default=200, ge=1, le=1000),
) -> dict[str, Any]:
    clauses = []
    params: list[Any] = []
    if criterion:
        clauses.append("criterion = ?")
        params.append(criterion.upper())
    if band:
        clauses.append("band = ?")
        params.append(band)
    if split:
        clauses.append("split = ?")
        params.append(split)
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM dataset_examples {where} ORDER BY created_at DESC LIMIT ?",
            (*params, limit),
        ).fetchall()
        total = conn.execute("SELECT COUNT(*) FROM dataset_examples").fetchone()[0]
        by_split = {
            r["split"]: r["cnt"]
            for r in conn.execute("SELECT split, COUNT(*) AS cnt FROM dataset_examples GROUP BY split").fetchall()
        }
    return {"total": total, "by_split": by_split, "examples": [dict(r) for r in rows]}


@app.post("/api/dataset")
def api_add_dataset_example(payload: DatasetCreateRequest) -> dict[str, Any]:
    if not payload.approved:
        raise HTTPException(400, "Only teacher-approved examples may be added to the training dataset.")
    rubric = load_rubric()
    if payload.band not in set(rubric["bands"]):
        raise HTTPException(400, f"Invalid band '{payload.band}'. Expected one of {rubric['bands']}.")
    c_hash = hash_content(f"{payload.strand}|{payload.student_work}")
    comment = (
        f"Suggested Band: {payload.band}\n"
        f"Evidence: {payload.evidence.strip()}\n"
        f"Gap: {payload.gap.strip()}\n"
        f"Next Step: {payload.next_step.strip()}"
    )
    ex_id = new_id()
    with get_conn() as conn:
        existing = conn.execute("SELECT id FROM dataset_examples WHERE content_hash = ?", (c_hash,)).fetchone()
        if existing:
            return {"status": "duplicate", "id": existing["id"]}
        conn.execute(
            """INSERT INTO dataset_examples
               (id, split, myp_year, criterion, strand, band, student_work, evidence, gap,
                next_step, teacher_comment, topic, approved, content_hash, version_tag, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'app-v1', ?)""",
            (
                ex_id, payload.split, payload.myp_year, payload.criterion.upper(),
                payload.strand, payload.band, payload.student_work.strip(),
                payload.evidence.strip(), payload.gap.strip(), payload.next_step.strip(),
                comment, payload.topic.strip(), c_hash, utc_now(),
            ),
        )
        log_audit(conn, "add_dataset_example", "dataset_example", ex_id, {"strand": payload.strand, "band": payload.band, "split": payload.split})
    return {"status": "created", "id": ex_id}


@app.delete("/api/dataset/{example_id}")
def api_delete_dataset_example(example_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM dataset_examples WHERE id = ?", (example_id,))
        if not cur.rowcount:
            raise HTTPException(404, "Dataset example not found.")
        log_audit(conn, "delete_dataset_example", "dataset_example", example_id)
    return {"deleted": example_id}


@app.get("/api/dataset/export")
def api_export_dataset(split: str = Query(default="train", pattern="^(train|val|test|all)$")) -> Response:
    rubric = load_rubric()
    with get_conn() as conn:
        if split == "all":
            rows = conn.execute("SELECT * FROM dataset_examples WHERE approved = 1 ORDER BY criterion, strand, band").fetchall()
        else:
            rows = conn.execute("SELECT * FROM dataset_examples WHERE approved = 1 AND split = ? ORDER BY criterion, strand, band", (split,)).fetchall()
    lines = []
    for r in rows:
        rec = {
            "messages": [
                {"role": "system", "content": rubric["system_prompt"]},
                {
                    "role": "user",
                    "content": (
                        f"Criterion: {r['criterion']} | MYP Year: {r['myp_year']}\n"
                        f"Strand: {r['strand']}\n"
                        f"Student Work: {r['student_work']}"
                    ),
                },
                {"role": "assistant", "content": r["teacher_comment"]},
            ],
            "meta": {
                "criterion": r["criterion"],
                "strand": r["strand"],
                "band": r["band"],
                "myp_year": r["myp_year"],
                "topic": r["topic"],
            },
        }
        lines.append(json.dumps(rec, ensure_ascii=False))
    content = ("\n".join(lines) + "\n") if lines else ""
    return Response(
        content=content,
        media_type="application/x-ndjson",
        headers={"Content-Disposition": f'attachment; filename="ib_design_{split}.jsonl"'},
    )


# --- Admin Overview ---
@app.get("/api/admin/overview")
def api_admin_overview() -> dict[str, Any]:
    with get_conn() as conn:
        cfg = get_config_dict(conn)
        counts = {
            "schools": conn.execute("SELECT COUNT(*) FROM schools").fetchone()[0],
            "users": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "kb_documents": conn.execute("SELECT COUNT(*) FROM kb_documents").fetchone()[0],
            "kb_chunks": conn.execute("SELECT COUNT(*) FROM kb_chunks").fetchone()[0],
            "submissions": conn.execute("SELECT COUNT(*) FROM student_submissions").fetchone()[0],
            "assessments": conn.execute("SELECT COUNT(*) FROM ai_assessments").fetchone()[0],
            "approved_assessments": conn.execute("SELECT COUNT(*) FROM ai_assessments WHERE teacher_approved = 1").fetchone()[0],
            "dataset_examples": conn.execute("SELECT COUNT(*) FROM dataset_examples").fetchone()[0],
        }
        audits = [dict(r) for r in conn.execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 20").fetchall()]
        inferences = [dict(r) for r in conn.execute("SELECT * FROM inference_logs ORDER BY created_at DESC LIMIT 15").fetchall()]
        by_crit = {
            r["criterion"]: r["cnt"]
            for r in conn.execute("SELECT criterion, COUNT(*) AS cnt FROM dataset_examples GROUP BY criterion").fetchall()
        }
    return {
        "active_model": cfg["chat_model"],
        "embed_model": cfg["embed_model"],
        "ollama": get_ollama_status(cfg["ollama_url"]),
        "counts": counts,
        "dataset_by_criterion": by_crit,
        "audit_logs": audits,
        "inference_logs": inferences,
    }


# Serve frontend statically at /
app.mount("/", StaticFiles(directory=str(APP_DIR), html=True), name="app")
