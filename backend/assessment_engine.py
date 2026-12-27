"""Evidence-first MYP Design Assessment Engine (Criteria A–D, Years 1–5)."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from backend.ai_engine import call_local_chat
from backend.config import DATASET_DIR, MYP_YEAR_PROFILES
from backend.database import log_audit, new_id, utc_now
from backend.rag_engine import search_kb


def load_rubric() -> dict[str, Any]:
    return json.loads((DATASET_DIR / "rubric.json").read_text(encoding="utf-8"))


def find_criterion_strand(rubric: dict[str, Any], criterion_id: str, strand_id: str = "") -> tuple[dict[str, Any], dict[str, Any]]:
    crit = next((c for c in rubric["criteria"] if c["id"] == criterion_id.upper()), rubric["criteria"][0])
    if strand_id:
        strand = next((s for s in crit["strands"] if s["id"].lower() == strand_id.lower()), crit["strands"][0])
    else:
        strand = crit["strands"][0]
    return crit, strand


def _fetch_exemplars(conn: sqlite3.Connection, criterion: str, strand: str, limit: int = 2) -> list[dict[str, Any]]:
    exact = conn.execute(
        """SELECT strand, band, student_work, teacher_comment FROM dataset_examples
           WHERE approved = 1 AND strand = ? ORDER BY created_at DESC LIMIT ?""",
        (strand, limit),
    ).fetchall()
    rows = [dict(r) for r in exact]
    if len(rows) < limit:
        more = conn.execute(
            """SELECT strand, band, student_work, teacher_comment FROM dataset_examples
               WHERE approved = 1 AND criterion = ? AND strand != ? ORDER BY created_at DESC LIMIT ?""",
            (criterion, strand, limit - len(rows)),
        ).fetchall()
        rows.extend(dict(r) for r in more)
    return rows


def _format_comment(style: str, result: dict[str, Any]) -> str:
    lvl = result.get("suggested_level", "Needs more evidence")
    ev = "; ".join(result.get("evidence_found", [])[:2]) or "limited documented evidence"
    gaps = "; ".join(result.get("missing_evidence", [])[:2]) or "further depth against the command term"
    imp = (result.get("improvements") or ["Add specific measurable evidence aligned to this strand."])[0]

    if style == "short":
        return f"Current level indication: {lvl}/8. You demonstrated {ev}. To move forward, {imp}"
    if style == "moderation":
        return (
            f"Suggested achievement band: {lvl}. Evidence observed in submission: {ev}. "
            f"Key missing elements preventing higher achievement: {gaps}. "
            f"Recommended action for teacher verification: {imp}"
        )
    # detailed (4-line format consistent with training dataset)
    return (
        f"Suggested Band: {lvl}\n"
        f"Evidence: {ev}\n"
        f"Gap: {gaps}\n"
        f"Next Step: {imp}"
    )


def _offline_evaluate(
    criterion: dict[str, Any],
    strand: dict[str, Any],
    myp_year: int,
    student_text: str,
    visual_notes: str,
    comment_style: str,
) -> dict[str, Any]:
    text = (student_text or "").strip()
    year_profile = MYP_YEAR_PROFILES.get(str(myp_year), MYP_YEAR_PROFILES["5"])

    if not text:
        res = {
            "criterion": criterion["id"],
            "strand": strand["id"],
            "myp_year": myp_year,
            "applicable_descriptor": strand["bandDescriptors"]["0"],
            "evidence_found": [],
            "strengths": [],
            "missing_evidence": [f"No extractable student evidence for {strand['id']} ({strand['title']})."],
            "weaknesses": ["Submission is empty or image-only without annotations."],
            "suggested_level": "0",
            "justification": "No text evidence was available to assess against this strand.",
            "improvements": [f"Add student evidence covering: {', '.join(strand['checklist'][:2])}."],
            "confidence_note": "Offline rule-based check (LLM not used). " + (visual_notes or "Add text evidence for evaluation."),
        }
        res["teacher_comment"] = _format_comment(comment_style, res)
        return res

    lower = text.lower()
    words = text.split()
    wc = len(words)
    has_numbers = bool(re.search(r"\d", text))
    matched_ev = [kw for kw in strand["signals"]["evidence"] if kw.lower() in lower]
    matched_just = [kw for kw in strand["signals"]["justification"] if kw.lower() in lower]

    min_target = year_profile["minWordsTarget"]
    score = 0
    if wc >= int(min_target * 0.35):
        score += 15
    if wc >= int(min_target * 0.7):
        score += 15
    if wc >= min_target:
        score += 10
    if has_numbers:
        score += 15
    score += min(len(matched_ev) * 7, 25)
    score += min(len(matched_just) * 7, 20)

    if score >= 82:
        band = "7-8"
    elif score >= 60:
        band = "5-6"
    elif score >= 34:
        band = "3-4"
    else:
        band = "1-2"

    first_sent = re.split(r"(?<=[.!?])\s+", text)[0][:150]
    evidence_found = [f'Opening excerpt ({wc} words): "{first_sent}{"…" if len(first_sent) == 150 else ""}"']
    if matched_ev:
        evidence_found.append("Relevant evidence cues observed: " + ", ".join(sorted(set(matched_ev))[:6]))

    strengths = []
    if wc >= int(min_target * 0.7):
        strengths.append(f"Provides a reasonably developed draft for {year_profile['label']}.")
    if has_numbers:
        strengths.append("Includes concrete numbers, measurements, or quantified detail.")
    if matched_just:
        strengths.append("Uses reasoning/justification terms aligned to the command term.")

    missing = []
    weaknesses = []
    if wc < int(min_target * 0.6):
        missing.append(f"Depth is brief ({wc} words vs ~{min_target}+ expected for {year_profile['label']}).")
    if not has_numbers:
        missing.append("No concrete measurements, quantities, survey figures, timings, or targets detected.")
    if len(matched_just) < 2:
        weaknesses.append(f"Limited analytical or justification language for '{strand['commandTerm']}'.")
    if len(matched_ev) < 2:
        weaknesses.append("Few strand-specific technical or research evidence markers detected.")

    conf = (
        f"Offline deterministic rubric estimate (no LLM inference ran — start Ollama for full AI analysis). "
        f"Adjusted for {year_profile['label']} ({year_profile['rigor']})."
    )
    if visual_notes:
        conf += f" {visual_notes}"

    res = {
        "criterion": criterion["id"],
        "strand": strand["id"],
        "myp_year": myp_year,
        "applicable_descriptor": strand["bandDescriptors"][band],
        "evidence_found": evidence_found,
        "strengths": strengths or ["Addresses the general topic of the strand."],
        "missing_evidence": missing or ["Teacher verification required for visual artifacts and data accuracy."],
        "weaknesses": weaknesses or ["Verify every claim links clearly across Criteria A–D."],
        "suggested_level": band,
        "justification": f"Rule-based evidence signal score ({score}/100) scaled to {year_profile['label']}. Always review as a teacher before approving.",
        "improvements": [
            f"Strengthen '{strand['checklist'][0]}' with measurable proof or direct client/test data.",
            f"Check alignment with {year_profile['commandPrefix']} expectations for {year_profile['label']}.",
        ],
        "confidence_note": conf,
    }
    res["teacher_comment"] = _format_comment(comment_style, res)
    return res


def run_assessment(
    conn: sqlite3.Connection,
    criterion_id: str,
    strand_id: str,
    student_text: str,
    myp_year: int = 5,
    mode: str = "auto",  # auto | ollama | offline
    comment_style: str = "detailed",  # short | detailed | moderation
    source_filename: str = "",
    visual_notes: str = "",
    model_override: str | None = None,
) -> dict[str, Any]:
    rubric = load_rubric()
    criterion, strand = find_criterion_strand(rubric, criterion_id, strand_id)
    year_profile = MYP_YEAR_PROFILES.get(str(myp_year), MYP_YEAR_PROFILES["5"])

    # 1. Save submission record
    sub_id = new_id()
    conn.execute(
        """INSERT INTO student_submissions (id, myp_year, criterion, strand, extracted_text, source_filename, visual_notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (sub_id, myp_year, criterion["id"], strand["id"], student_text, source_filename, visual_notes, utc_now()),
    )

    # 2. Retrieve relevant KB chunks (RAG — keep concise for fast local CPU inference)
    rag_query = f"Criterion {criterion['id']} {strand['id']} {strand['title']} MYP Year {myp_year} {student_text[:220]}"
    rag_out = search_kb(conn, rag_query, criterion=criterion["id"], myp_year=myp_year, top_k=2)
    rag_sources = rag_out["results"]

    # 3. Evaluate via local Ollama or honest offline rubric fallback
    engine_mode = "offline_rubric"
    model_name = "deterministic-rubric-v1"
    result: dict[str, Any] | None = None
    fallback_reason = ""

    if mode in ("auto", "ollama") and student_text.strip():
        exemplars = _fetch_exemplars(conn, criterion["id"], strand["id"], limit=1)
        kb_context = "\n".join(
            f"[{s['source_path'] or s['title']}] {s['snippet'][:240]}" for s in rag_sources
        )
        ex_context = "\n".join(
            f"Ex ({e['strand']}, {e['band']}): {e['student_work'][:220]} => {e['teacher_comment'][:220]}"
            for e in exemplars
        )
        descriptors = "\n".join(f"- {b}: {strand['bandDescriptors'][b]}" for b in rubric["bands"])

        style_instructions = {
            "short": "Write teacher_comment in 2–3 direct, concise sentences addressing the student.",
            "detailed": "Write teacher_comment using exact 4 lines: Suggested Band:, Evidence:, Gap:, Next Step:.",
            "moderation": "Write teacher_comment in 3–4 formal moderation sentences citing descriptors and missing evidence.",
        }.get(comment_style, "Write teacher_comment using exact 4 lines: Suggested Band:, Evidence:, Gap:, Next Step:.")

        sys_prompt = (
            "You are an experienced IB MYP Design teacher. Evaluate ONLY actual evidence present in the student work. "
            "NEVER invent missing sketches, photos, measurements, or test results. "
            "Return ONLY valid JSON with these exact keys: "
            "suggested_level (one of '0','1-2','3-4','5-6','7-8','Needs more evidence'), "
            "applicable_descriptor (string), evidence_found (list of strings), strengths (list of strings), "
            "missing_evidence (list of strings), weaknesses (list of strings), justification (string), "
            "improvements (list of strings), confidence_note (string), teacher_comment (string). "
            f"Avoid generic praise or AI fluff. {style_instructions}"
        )
        user_prompt = (
            f"MYP Year: {year_profile['label']} — {year_profile['rigor']}\n"
            f"Year-Level Expectations: {year_profile['commandPrefix']}. {year_profile['expectation']}\n"
            f"Criterion: {criterion['id']} - {criterion['name']}\n"
            f"Strand: {strand['id']} - {strand['title']} (Command term: {strand['commandTerm']})\n"
            f"Descriptors:\n{descriptors}\n\n"
            f"Retrieved Knowledge Base Guidance:\n{kb_context or 'None indexed yet.'}\n\n"
            f"Approved Teacher Examples:\n{ex_context or 'None'}\n\n"
            f"Visual/File Notes: {visual_notes or 'None'}\n\n"
            f"Student Submission:\n{student_text.strip()}"
        )
        try:
            llm_out = call_local_chat(
                conn,
                messages=[
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                task_type="assessment",
                model_override=model_override,
                temperature=0.2,
                timeout=150,
                expect_json=True,
            )
            parsed = json.loads(llm_out["content"])
            result = {
                "criterion": criterion["id"],
                "strand": strand["id"],
                "myp_year": myp_year,
                "applicable_descriptor": str(parsed.get("applicable_descriptor", "")),
                "evidence_found": list(parsed.get("evidence_found", [])),
                "strengths": list(parsed.get("strengths", [])),
                "missing_evidence": list(parsed.get("missing_evidence", [])),
                "weaknesses": list(parsed.get("weaknesses", [])),
                "suggested_level": str(parsed.get("suggested_level", "Needs more evidence")),
                "justification": str(parsed.get("justification", "")),
                "improvements": list(parsed.get("improvements", [])),
                "confidence_note": str(parsed.get("confidence_note", "")) + (f" {visual_notes}" if visual_notes else ""),
                "teacher_comment": str(parsed.get("teacher_comment", "")),
            }
            engine_mode = "ollama_rag"
            model_name = llm_out["model"]
        except Exception as exc:
            if mode == "ollama":
                raise
            fallback_reason = f"Local Ollama unavailable — used offline rubric instead ({exc})"

    if result is None:
        result = _offline_evaluate(criterion, strand, myp_year, student_text, visual_notes, comment_style)
        if fallback_reason:
            result["confidence_note"] = fallback_reason

    assessment_id = new_id()
    now = utc_now()
    conn.execute(
        """INSERT INTO ai_assessments
           (id, submission_id, model_name, engine_mode, suggested_level, result_json, rag_sources_json,
            comment_style, teacher_comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            assessment_id,
            sub_id,
            model_name,
            engine_mode,
            result["suggested_level"],
            json.dumps(result),
            json.dumps(rag_sources),
            comment_style,
            result["teacher_comment"],
            now,
        ),
    )
    log_audit(
        conn,
        "run_assessment",
        "ai_assessment",
        assessment_id,
        {"criterion": criterion["id"], "strand": strand["id"], "myp_year": myp_year, "engine_mode": engine_mode, "model": model_name},
    )
    return {
        "assessment_id": assessment_id,
        "submission_id": sub_id,
        "engine_mode": engine_mode,
        "model_name": model_name,
        "rag_mode": rag_out["mode"],
        "rag_sources": rag_sources,
        "result": result,
        "teacher_approved": False,
        "created_at": now,
    }
