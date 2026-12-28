"""Full IB MYP Design ePortfolio Upload -> Smart Auto-Split -> Strand-Accurate A–D Assessment Report.

Key fixes:
  - Never discards text before the first matched Criterion heading (fixes Criterion A = 0 words)
  - Supports A1/A.1/A.i/Criterion A/Inquiring & Analysing heading variants
  - Evaluates all 4 strands (i, ii, iii, iv) separately for best-fit 0–8 scoring (no blind 8/8 from word count!)
  - Strips copied IB rubric instruction lines before scoring so prompt text never inflates scores
  - Flags PDFs exceeding the official IB 40-page limit and visual/image evidence needing teacher review
"""

from __future__ import annotations

import io
import json
import re
import sqlite3
from pathlib import Path
from typing import Any

from backend.assessment_engine import load_rubric, run_assessment
from backend.database import log_audit, new_id, utc_now
from backend.doc_processor import extract_from_bytes

MAX_IB_PAGES = 40

CRITERION_PATTERNS: dict[str, list[re.Pattern[str]]] = {
    "A": [
        re.compile(r"(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*a\b(?:\s*[:\-–—]|\s+inquiring|\s*$)", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?a\s*[:\-–—.]?\s*inquiring\s+(?:and|&)\s+analys", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?inquiring\s+(?:and|&)\s+analys", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?a[\.\s\-]?1\s*[:\-–—.]\s*(?:explain|need|problem)", re.IGNORECASE),
    ],
    "B": [
        re.compile(r"(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*b\b(?:\s*[:\-–—]|\s+developing|\s*$)", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?b\s*[:\-–—.]?\s*developing\s+ideas", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?developing\s+ideas\s*$", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?b[\.\s\-]?1\s*[:\-–—.]\s*(?:develop|design\s+spec|success)", re.IGNORECASE),
    ],
    "C": [
        re.compile(r"(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*c\b(?:\s*[:\-–—]|\s+creating|\s*$)", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?c\s*[:\-–—.]?\s*creating\s+the\s+solution", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?creating\s+the\s+solution\s*$", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?c[\.\s\-]?1\s*[:\-–—.]\s*(?:construct|plan|logical)", re.IGNORECASE),
    ],
    "D": [
        re.compile(r"(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*d\b(?:\s*[:\-–—]|\s+evaluating|\s*$)", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?d\s*[:\-–—.]?\s*evaluating", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?evaluating\s*$", re.IGNORECASE),
        re.compile(r"^\s*(?:#+\s*)?d[\.\s\-]?1\s*[:\-–—.]\s*(?:design|test|evaluate)", re.IGNORECASE),
    ],
}

# Remove copied IB rubric headers / page markers so they don't fake student evidence
PROMPT_BOILERPLATE_RE = re.compile(
    r"^(?:"
    r"\[Page\s+\d+\]|"
    r"criterion\s+[abcd]\s*[:\-–—].*|"
    r"[abcd][\.\s\-]?[1-4i]{1,3}\s*[:\-–—]?\s*(?:explain and justify the need|identify and prioriti|analyse a range|develop a detailed design brief|develops? (?:a )?detailed design spec|constructs? a (?:detailed and )?logical plan|demonstrates? excellent technical|follow the plan|fully justify changes|design detailed and relevant testing|critically evaluate|explain how the solution could be improved|explain the impact).*|"
    r"page\s+\d+\s*(?:of\s*\d+)?$"
    r")$",
    re.IGNORECASE,
)


def strip_boilerplate(text: str) -> str:
    kept = []
    for line in (text or "").splitlines():
        s = line.strip()
        if not s:
            continue
        if PROMPT_BOILERPLATE_RE.match(s):
            continue
        kept.append(s)
    return "\n".join(kept).strip()


def ensure_report_tables(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS assessment_reports (
            id TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            myp_year INTEGER NOT NULL DEFAULT 5,
            page_count INTEGER,
            page_limit_ok INTEGER,
            segmentation_confidence TEXT NOT NULL,
            total_level INTEGER NOT NULL DEFAULT 0,
            max_total INTEGER NOT NULL DEFAULT 32,
            executive_summary TEXT DEFAULT '',
            criteria_json TEXT NOT NULL,
            visual_notes TEXT DEFAULT '',
            engine_mode TEXT NOT NULL,
            model_name TEXT NOT NULL,
            teacher_approved INTEGER NOT NULL DEFAULT 0,
            created_by TEXT DEFAULT 'teacher_local',
            reviewed_at TEXT,
            created_at TEXT NOT NULL
        )
        """
    )


def detect_pdf_page_count(filename: str, raw: bytes) -> int | None:
    if Path(filename).suffix.lower() != ".pdf":
        return None
    try:
        from pypdf import PdfReader

        return len(PdfReader(io.BytesIO(raw)).pages)
    except Exception:
        return None


def _strip_toc_noise(lines: list[str]) -> list[str]:
    """Ignore lines that look like a Table of Contents entry (e.g. 'Criterion A .... 3')."""
    out = []
    for line in lines:
        if re.search(r"\.{3,}\s*\d+\s*$", line.strip()):
            continue
        out.append(line)
    return out


def split_into_criteria(full_text: str) -> tuple[dict[str, str], str]:
    """Split a full ePortfolio text into Criteria A, B, C, and D without dropping pre-header text."""
    lines = _strip_toc_noise((full_text or "").splitlines())
    buckets: dict[str, list[str]] = {"A": [], "B": [], "C": [], "D": []}
    preamble: list[str] = []
    current: str | None = None
    hits: set[str] = set()

    for line in lines:
        s = line.strip()
        matched_crit = None
        if 3 <= len(s) <= 130:
            for crit_id, patterns in CRITERION_PATTERNS.items():
                if any(p.search(s) for p in patterns):
                    matched_crit = crit_id
                    break
        if matched_crit:
            current = matched_crit
            hits.add(matched_crit)
        if current:
            buckets[current].append(line)
        elif s:
            preamble.append(line)

    # CRITICAL FIX: Never discard text that appeared before the first matched heading!
    # E.g. if Criterion A's title was styled as an image or skipped, recover preamble text into A!
    if preamble and not buckets["A"] and ("B" in hits or "C" in hits):
        pre_text = "\n".join(preamble).strip()
        if len(pre_text.split()) >= 25:
            buckets["A"] = preamble
            hits.add("A")

    if len(hits) >= 3:
        conf = "high"
    elif len(hits) >= 1:
        conf = "medium"
    else:
        conf = "low"
        chunks = [p.strip() for p in re.split(r"\n{2,}", full_text) if p.strip()]
        kw_map = {
            "A": ("research", "survey", "interview", "existing product", "design brief", "target audience", "client"),
            "B": ("specification", "accessfm", "design idea", "sketch", "decision matrix", "orthographic", "wireframe", "cad"),
            "C": ("logical plan", "technical skill", "manufactur", "laser", "solder", "sewing", "modification", "changed from"),
            "D": ("testing method", "evaluate", "pass", "fail", "improvement", "impact on client", "questionnaire"),
        }
        for para in chunks:
            low = para.lower()
            scores = {c: sum(1 for k in kw_map[c] if k in low) for c in kw_map}
            best_c = max(scores.keys(), key=lambda c: scores[c])
            if scores[best_c] > 0:
                buckets[best_c].append(para)

    sections = {c: "\n".join(buckets[c]).strip() for c in ("A", "B", "C", "D")}
    if not any(sections.values()) and (full_text or "").strip():
        sections["A"] = full_text.strip()
        conf = "low"
    return sections, conf


# Strict, anti-fluff, strand-by-strand evidence rules (used when Ollama is offline)
STRAND_RULES: dict[str, list[dict[str, Any]]] = {
    "A": [
        {"id": "A.i", "name": "Need for a solution", "cues": [r"\b\d{1,3}\s*(?:%|percent)\b", r"\b(?:survey|interview|poll|observed|observation)\b", r"\b\d+\s*(?:students|users|people|respondents|minutes|hours|times)\b", r"\b(?:client|target audience|stakeholder)\b", r"\b(?:justify|consequence|impact|urgent|problem)\b"]},
        {"id": "A.ii", "name": "Research plan", "cues": [r"\bprimary\b", r"\bsecondary\b", r"\bpriorit", r"\b(?:high|medium|low)\s*(?:priority)?\b", r"\b(?:question|source|method|interview|datasheet|standard)\b"]},
        {"id": "A.iii", "name": "Existing products", "cues": [r"\b(?:product|existing|competitor|app|model)\s*[1-5a-d]?\b", r"(?:\$|€|£)\s*\d+|\d+\s*(?:mm|cm|g|kg|stars)", r"\b(?:strength|weakness|advantage|disadvantage|pro|con|limitation)\b", r"\b(?:takeaway|inspire|adopt|avoid|compare)\b", r"\b(?:sustainab|recycl|durab|material)\b"]},
        {"id": "A.iv", "name": "Design brief", "cues": [r"\bdesign brief\b", r"\b(?:intend|aim|will design|will create)\b", r"\b(?:constraint|budget|deadline|timeline|weeks?|footprint)\b", r"\b(?:based on|summar|findings?|research showed|therefore)\b", r"\b(?:client|target audience|user)\b"]},
    ],
    "B": [
        {"id": "B.i", "name": "Design specification", "cues": [r"\b(?:spec(?:ification)?|criterion|access\s*fm)\b", r"\b\d+(?:\.\d+)?\s*(?:mm|cm|m|g|kg|ml|min|sec|s|hours?|%|px|db|n)\b", r"(?:≤|≥|<=|>=|±|\$|€|£)\s*\d+", r"\b(?:test|measure|verify|check|scale|gauge)\b", r"\b(?:safety|environment|cost|size|aesthetics?|function|material)\b"]},
        {"id": "B.ii", "name": "Feasible design ideas", "cues": [r"\b(?:idea|concept|design|option|sketch)\s*(?:1|2|3|4|one|two|three)\b", r"\b(?:annotat|label|dimension|material|joint|mechanism|layout)\b", r"\b(?:idea\s*3|concept\s*3|option\s*3|design\s*3|idea\s*4)\b", r"\b(?:pros?|cons?|strength|weakness|feasible)\b", r"\b\d+\s*(?:mm|cm|px)\b"]},
        {"id": "B.iii", "name": "Chosen design justification", "cues": [r"\b(?:chosen|selected|final design|i chose|winning)\b", r"\b(?:matrix|score|weighted|rating|out of|\d+/\d+)\b", r"\b(?:trade[- ]?off|compared|whereas|however|outperform)\b", r"\b(?:client|user|peer|feedback)\b", r"\b(?:spec(?:ification)?|criteria)\b"]},
        {"id": "B.iv", "name": "Planning drawings & requirements", "cues": [r"\b(?:orthographic|isometric|exploded|cad|wireframe|working drawing|flowchart|diagram)\b", r"\b(?:scale|1:\d+|tolerance|±\s*\d+)\b", r"\b(?:cut list|bill of materials|bom|qty|quantity|dimensions?)\b", r"\b(?:tools?|equipment|software|laser|saw|drill|ppe|safety)\b", r"\b\d+\s*(?:mm|cm)\s*(?:×|x)\s*\d+"]},
    ],
    "C": [
        {"id": "C.i", "name": "Logical plan", "cues": [r"\b(?:step|lesson|day|week|phase)\s*(?:1|2|3|4|5)\b", r"\b\d+\s*(?:min|minutes|hrs?|hours?|lessons?)\b", r"\b(?:materials?|tools?|equipment|resources?)\b", r"\b(?:safety|ppe|goggles|mask|exhaust|quality|check|dry|cure)\b", r"\b(?:total|efficient|parallel|while)\b"]},
        {"id": "C.ii", "name": "Technical skills", "cues": [r"\b(?:caliper|jig|clamp|tolerance|settings?|speed|power|rpm|layer height|infill|voltage|stitch|needle|code|function|api|css|html|python|javascript)\b", r"\b\d+(?:\.\d+)?\s*(?:mm|cm|%|°|degrees|px|g|kg)\b", r"\b(?:accuracy|precision|calibrat|aligned|tested|debug)\b", r"\b(?:safety|ppe|goggles|guard|ventilation|fume)\b", r"\b(?:troubleshoot|fixed|solved|refined|finish)\b"]},
        {"id": "C.iii", "name": "Follow the plan", "cues": [r"\b(?:planned|actual)\b", r"\b(?:variance|behind|ahead|on time|on schedule|delayed)\b", r"\b(?:completed|finished|step\s*\d)\b", r"\b(?:functions?|works?|operational|intended|verified)\b", r"\b(?:photo|fig\.?|figure|screenshot|log)\b"]},
        {"id": "C.iv", "name": "Justify changes", "cues": [r"\b(?:original(?:ly)?|instead|before|after)\b", r"\b(?:change[ds]?|modif(?:ied|ication)|switched|replaced|widened|adjusted)\b", r"\b(?:because|reason|due to|failed|cracked|snagged|error)\b", r"\b(?:impact|effect|cost|weight|time|safety|spec(?:ification)?)\b", r"\b\d+\s*(?:mm|cm|min|minutes|g|kg|\$|€|£)\b"]},
    ],
    "D": [
        {"id": "D.i", "name": "Testing methods", "cues": [r"\b(?:test|trial|protocol)\s*(?:1|2|3|4)?\b", r"\b(?:participants?|users?|students?|sample|trials?|repeats?)\b", r"\b(?:stopwatch|ruler|scale|caliper|likert|1[-–]5|1[-–]10|questionnaire|survey)\b", r"\b(?:quantitative|qualitative|repeatable|fair|control|variable)\b", r"\b(?:pass|threshold|target|measure)\b"]},
        {"id": "D.ii", "name": "Evaluate vs specification", "cues": [r"\b(?:target|actual|measured|average|mean|result)\b", r"\b(?:pass(?:ed)?|fail(?:ed)?|partial(?:ly)?|met|exceeded)\b", r"\b\d+(?:\.\d+)?\s*(?:%|s|sec|min|mm|cm|kg|g|/\d+)\b", r"\b(?:because|due to|cause|limitation|shortfall|however|although)\b", r"\b(?:spec(?:ification)?|criterion)\b"]},
        {"id": "D.iii", "name": "Improvements", "cues": [r"\b(?:improv(?:e|ement)|redesign|upgrade|priority|next time|future)\b", r"\b(?:replace|add|increase|reduce|modify|switch|chamfer|nest)\b", r"\b(?:would|expected|estimated|projected|benefit|gain)\b", r"\b(?:spec|test|failed|feedback|weakness)\b", r"\b(?:trade[- ]?off|cost|weight|time|durability|re-?test)\b"]},
        {"id": "D.iv", "name": "Client/audience impact", "cues": [r"\b(?:client|audience|user|student|customer|teacher)\b", r"\b(?:quote|reported|said|feedback|interview|trial)\b", r"\b(?:before|after|saved|dropped|reduced|increased)\b", r"\b(?:environment|sustainab|long[- ]?term|social|economic|accessibility|maintenance)\b", r"\b(?:limitation|drawback|unintended|barrier)\b"]},
    ],
}


def _extract_sample_evidence(clean_text: str) -> str:
    """Grab one concrete sentence containing a metric/measurement or user fact — never copied headers."""
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n", clean_text) if len(s.strip()) >= 30]
    for s in sents:
        if re.search(r"\b\d+(?:\.\d+)?\s*(?:%|mm|cm|kg|g|min|sec|hours?|users?|students?|/|\$|€|£)", s, re.IGNORECASE):
            return s[:165] + ("…" if len(s) > 165 else "")
    return (sents[0][:165] + ("…" if len(sents[0]) > 165 else "")) if sents else ""


def evaluate_criterion_strict_rubric(
    criterion_id: str,
    criterion_name: str,
    raw_section: str,
    myp_year: int,
    comment_style: str,
    visual_notes: str,
) -> dict[str, Any]:
    clean = strip_boilerplate(raw_section)
    words = clean.split()
    wc = len(words)

    if wc < 10:
        return {
            "suggested_level": 0,
            "suggested_band": "0",
            "strengths": [],
            "evidence_found": [],
            "missing_evidence": [f"No substantial student evidence detected for Criterion {criterion_id}."],
            "weaknesses": ["Section is empty or only contains headings/images without readable text."],
            "improvements": [f"Ensure Criterion {criterion_id} has extractable text covering all 4 strands (i–iv)."],
            "confidence_note": "No assessable text found. " + (visual_notes or ""),
            "comment": f"Level: 0/8. No extractable student evidence was detected for Criterion {criterion_id}. Check whether this section is image-only/scanned or missing from the document.",
        }

    # Score each of the 4 strands (0.0 – 2.0 points each => total 0–8!)
    strand_scores = []
    strong_strands = []
    weak_strands = []
    missing_strands = []
    for sr in STRAND_RULES[criterion_id]:
        hits = sum(1 for pat in sr["cues"] if re.search(pat, clean, re.IGNORECASE))
        # Year scaling: Year 1 needs fewer cues for 2.0 than Year 5
        high_thresh = 4 if myp_year >= 4 else 3
        mid_thresh = 2 if myp_year >= 3 else 1
        if hits >= high_thresh:
            pts = 2.0
            strong_strands.append(f"{sr['id']} ({sr['name']})")
        elif hits >= mid_thresh:
            pts = 1.25
            weak_strands.append(f"{sr['id']} ({sr['name']}) — partial evidence ({hits}/5 indicators)")
        elif hits == 1:
            pts = 0.5
            missing_strands.append(f"{sr['id']} ({sr['name']}) — very limited evidence")
        else:
            pts = 0.0
            missing_strands.append(f"{sr['id']} ({sr['name']}) — not evidenced in text")
        strand_scores.append(pts)

    raw_total = sum(strand_scores)

    # Anti-fluff penalty: very short or very vague text cannot earn 7-8
    has_real_metrics = len(re.findall(r"\b\d+(?:\.\d+)?\s*(?:%|mm|cm|m|g|kg|min|minutes|sec|s|hours?|students?|users?|/\d+|\$|€|£)", clean, re.IGNORECASE))
    if has_real_metrics == 0:
        raw_total = min(raw_total, 4.0)
    elif has_real_metrics < 3 and myp_year >= 4:
        raw_total = min(raw_total, 6.0)

    # Honesty cap for visual-heavy criteria (text-only fallback cannot verify photos/drawings alone)
    if criterion_id in ("B", "C") and raw_total > 6.5:
        raw_total = 6.0

    # Extra discipline for short fragments
    if wc < 60:
        raw_total = min(raw_total, 4.0)

    level = max(1, min(8, round(raw_total)))
    band = "1-2" if level <= 2 else "3-4" if level <= 4 else "5-6" if level <= 6 else "7-8"

    sample_ev = _extract_sample_evidence(clean)
    evidence_found = [f'Sample student evidence ({wc} cleaned words, {has_real_metrics} quantified metric(s)): "{sample_ev}"'] if sample_ev else []
    strengths = [f"Strong textual indicators in: {', '.join(strong_strands)}."] if strong_strands else ["Attempts the criterion topic."]
    missing_all = missing_strands + ([f"Visual evidence (drawings/photos) in Criterion {criterion_id} requires teacher inspection."] if criterion_id in ("B", "C") else [])
    improvements = [
        f"Prioritize adding specific, data-backed evidence to: {', '.join(s.split(' —')[0] for s in (missing_strands or weak_strands)[:2]) or 'justify claims with deeper evaluation'}."
    ]
    if criterion_id in ("B", "C"):
        improvements.append("Teacher: visually verify drawings, annotations, and manufacturing photos before finalizing 7–8.")

    if comment_style == "short":
        comment = f"Preliminary level: {level}/8 (band {band}). " + (f"Strongest areas: {', '.join(strong_strands)}. " if strong_strands else "") + improvements[0]
    elif comment_style == "moderation":
        comment = (
            f"Best-fit rubric estimate: {level}/8 ({band}) across strands i–iv (excluding copied prompt headings). "
            f"Solid evidence cues: {', '.join(strong_strands) if strong_strands else 'limited'}. "
            f"Gaps preventing higher achievement: {', '.join(missing_strands + weak_strands) if (missing_strands or weak_strands) else 'visual verification required'}."
        )
    else:
        comment = (
            f"Suggested Level: {level}/8 (Band {band})\n"
            f"Evidence: {sample_ev or 'Limited quantified text evidence found.'}\n"
            f"Gap: {'; '.join((missing_strands + weak_strands)[:3]) or 'Needs teacher visual check of diagrams/photos before awarding 7–8.'}\n"
            f"Next Step: {improvements[0]}"
        )

    return {
        "suggested_level": level,
        "suggested_band": band,
        "strengths": strengths,
        "evidence_found": evidence_found,
        "missing_evidence": missing_all,
        "weaknesses": weak_strands,
        "improvements": improvements,
        "confidence_note": "Strict strand-by-strand rubric estimate (Ollama offline — start Ollama for full AI analysis). Text-only check caps B/C at 6/8 pending visual review.",
        "comment": comment,
    }


def band_to_numeric(band: str, text_len: int) -> int:
    b = (band or "").strip()
    if b in {"0", "1", "2", "3", "4", "5", "6", "7", "8"}:
        return int(b)
    if b == "1-2":
        return 2 if text_len >= 80 else 1
    if b == "3-4":
        return 4 if text_len >= 180 else 3
    if b == "5-6":
        return 6 if text_len >= 320 else 5
    if b == "7-8":
        return 8 if text_len >= 500 else 7
    return 0


def assess_full_eportfolio(
    conn: sqlite3.Connection,
    filename: str,
    raw: bytes,
    myp_year: int = 5,
    mode: str = "auto",
    comment_style: str = "detailed",
    model_override: str | None = None,
    actor: str = "teacher_local",
) -> dict[str, Any]:
    ensure_report_tables(conn)
    extracted = extract_from_bytes(filename, raw)
    full_text = extracted["text"]
    page_count = detect_pdf_page_count(filename, raw)
    page_limit_ok = None if page_count is None else (page_count <= MAX_IB_PAGES)
    visual_notes = extracted.get("visual_notes", "")

    if page_count is not None and page_count > MAX_IB_PAGES:
        limit_warn = (
            f"COMPLIANCE WARNING: Document has {page_count} pages, exceeding the IB MYP Design "
            f"{MAX_IB_PAGES}-page ePortfolio limit. Moderators do not assess content past page {MAX_IB_PAGES}."
        )
        visual_notes = f"{limit_warn} {visual_notes}".strip()

    sections, seg_conf = split_into_criteria(full_text)
    rubric = load_rubric()
    crit_names = {c["id"]: c["name"] for c in rubric["criteria"]}

    criteria_results: dict[str, Any] = {}
    total_level = 0
    modes_used: set[str] = set()
    models_used: set[str] = set()

    last_ai_error = ""
    for crit_id in ("A", "B", "C", "D"):
        section_text = sections[crit_id]
        clean_text = strip_boilerplate(section_text)
        # Keep head + tail within ~2,600 chars so 4B/8B CPU inference stays fast & avoids timeouts
        if len(clean_text) > 2600:
            trimmed = clean_text[:1700] + "\n[...middle section excerpted for speed...]\n" + clean_text[-800:]
        else:
            trimmed = clean_text
        res_ai = None

        if mode in ("auto", "ollama") and len(clean_text.split()) >= 10:
            try:
                res_ai = run_assessment(
                    conn=conn,
                    criterion_id=crit_id,
                    strand_id=f"{crit_id}.i",
                    student_text=trimmed,
                    myp_year=myp_year,
                    mode="ollama",
                    comment_style=comment_style,
                    source_filename=filename,
                    visual_notes=visual_notes,
                    model_override=model_override,
                )
            except Exception as exc:
                last_ai_error = str(exc)
                if mode == "ollama":
                    raise
                res_ai = None

        if res_ai is not None:
            r = res_ai["result"]
            lvl_int = band_to_numeric(r["suggested_level"], len(clean_text.split()))
            criteria_results[crit_id] = {
                "criterion": crit_id,
                "name": crit_names[crit_id],
                "assessment_id": res_ai["assessment_id"],
                "word_count": len(clean_text.split()),
                "excerpt": clean_text[:400] + ("…" if len(clean_text) > 400 else ""),
                "suggested_band": r["suggested_level"],
                "suggested_level": lvl_int,
                "override_level": None,
                "strengths": r.get("strengths", []),
                "evidence_found": r.get("evidence_found", []),
                "missing_evidence": r.get("missing_evidence", []),
                "weaknesses": r.get("weaknesses", []),
                "improvements": r.get("improvements", []),
                "comment": r.get("teacher_comment", ""),
                "confidence_note": r.get("confidence_note", ""),
                "rag_sources": [s.get("source_path") or s.get("title") for s in res_ai.get("rag_sources", [])],
            }
            modes_used.add("ollama_rag")
            models_used.add(res_ai["model_name"])
            total_level += lvl_int
        else:
            ev = evaluate_criterion_strict_rubric(crit_id, crit_names[crit_id], section_text, myp_year, comment_style, visual_notes)
            # Retrieve KB citations for transparency
            from backend.rag_engine import search_kb
            kb_hits = search_kb(conn, f"Criterion {crit_id} {crit_names[crit_id]} MYP Year {myp_year}", criterion=crit_id, myp_year=myp_year, top_k=2)["results"]
            criteria_results[crit_id] = {
                "criterion": crit_id,
                "name": crit_names[crit_id],
                "assessment_id": None,
                "word_count": len(clean_text.split()),
                "excerpt": clean_text[:400] + ("…" if len(clean_text) > 400 else ""),
                "suggested_band": ev["suggested_band"],
                "suggested_level": ev["suggested_level"],
                "override_level": None,
                "strengths": ev["strengths"],
                "evidence_found": ev["evidence_found"],
                "missing_evidence": ev["missing_evidence"],
                "weaknesses": ev["weaknesses"],
                "improvements": ev["improvements"],
                "comment": ev["comment"],
                "confidence_note": ev["confidence_note"],
                "rag_sources": [s.get("source_path") or s.get("title") for s in kb_hits],
            }
            modes_used.add("strict_rubric_v2")
            models_used.add("strand-rubric-v2")
            total_level += ev["suggested_level"]

    engine_mode = "ollama_rag" if "ollama_rag" in modes_used else "strict_rubric_v2"
    model_name = ", ".join(sorted(models_used))

    summary_parts = [
        f"'{filename}' (MYP Year {myp_year}) — "
        f"A: {criteria_results['A']['suggested_level']}/8 · "
        f"B: {criteria_results['B']['suggested_level']}/8 · "
        f"C: {criteria_results['C']['suggested_level']}/8 · "
        f"D: {criteria_results['D']['suggested_level']}/8 "
        f"(Total: {total_level}/32)."
    ]
    if engine_mode != "ollama_rag":
        if "timed out" in last_ai_error.lower():
            summary_parts.append(f"Scored with strict strand rubric because local AI timed out ({last_ai_error}).")
        else:
            summary_parts.append("Scored with strict strand-by-strand rubric (Ollama was unavailable — start Ollama for full AI analysis).")
    if page_limit_ok is False:
        summary_parts.append(f"Warning: {page_count} pages exceeds the IB 40-page limit.")
    summary_parts.append("Verify drawings/photos visually before approving final grades.")
    exec_summary = " ".join(summary_parts)

    report_id = new_id()
    now = utc_now()
    conn.execute(
        """INSERT INTO assessment_reports
           (id, filename, myp_year, page_count, page_limit_ok, segmentation_confidence,
            total_level, max_total, executive_summary, criteria_json, visual_notes,
            engine_mode, model_name, teacher_approved, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 32, ?, ?, ?, ?, ?, 0, ?, ?)""",
        (
            report_id, filename, myp_year, page_count,
            None if page_limit_ok is None else (1 if page_limit_ok else 0),
            seg_conf, total_level, exec_summary, json.dumps(criteria_results),
            visual_notes, engine_mode, model_name, actor, now,
        ),
    )
    log_audit(conn, "assess_full_eportfolio", "assessment_report", report_id, {"filename": filename, "total": total_level, "pages": page_count, "mode": engine_mode}, actor=actor)
    return {
        "id": report_id,
        "filename": filename,
        "myp_year": myp_year,
        "page_count": page_count,
        "page_limit_ok": page_limit_ok,
        "segmentation_confidence": seg_conf,
        "total_level": total_level,
        "max_total": 32,
        "executive_summary": exec_summary,
        "criteria": criteria_results,
        "visual_notes": visual_notes,
        "engine_mode": engine_mode,
        "model_name": model_name,
        "teacher_approved": False,
        "created_at": now,
    }


def get_report(conn: sqlite3.Connection, report_id: str) -> dict[str, Any] | None:
    ensure_report_tables(conn)
    row = conn.execute("SELECT * FROM assessment_reports WHERE id = ?", (report_id,)).fetchone()
    if not row:
        return None
    return {
        "id": row["id"],
        "filename": row["filename"],
        "myp_year": row["myp_year"],
        "page_count": row["page_count"],
        "page_limit_ok": None if row["page_limit_ok"] is None else bool(row["page_limit_ok"]),
        "segmentation_confidence": row["segmentation_confidence"],
        "total_level": row["total_level"],
        "max_total": row["max_total"],
        "executive_summary": row["executive_summary"],
        "criteria": json.loads(row["criteria_json"]),
        "visual_notes": row["visual_notes"],
        "engine_mode": row["engine_mode"],
        "model_name": row["model_name"],
        "teacher_approved": bool(row["teacher_approved"]),
        "created_by": row["created_by"],
        "created_at": row["created_at"],
        "reviewed_at": row["reviewed_at"],
    }


def export_report_docx(report: dict[str, Any]) -> bytes:
    """Export a clean, ready-to-share Word Assessment Report."""
    from docx import Document
    from docx.shared import Pt, RGBColor

    doc = Document()
    h = doc.add_heading("DEA App — IB MYP Design Assessment Report", level=0)
    for run in h.runs:
        run.font.color.rgb = RGBColor(0x1D, 0x5B, 0x4C)
    byline = doc.add_paragraph()
    rb = byline.add_run("Design ePortfolio Assessment App by CcMaurice")
    rb.italic = True
    rb.font.size = Pt(10)
    rb.font.color.rgb = RGBColor(0x5D, 0x66, 0x70)

    meta = [
        f"Submission File: {report['filename']}",
        f"MYP Year Level: Year {report['myp_year']}",
        f"Page Check: {report['page_count']} pages ({'Within 40-page limit' if report['page_limit_ok'] else 'EXCEEDS 40-page limit!'})" if report.get("page_count") is not None else "Page Check: N/A (non-PDF file)",
        f"Total Score: {report['total_level']} / {report['max_total']}",
        f"Status: {'Teacher Approved' if report['teacher_approved'] else 'Provisional — Pending Teacher Review'}",
        f"Scoring Mode: {report['engine_mode']} ({report['model_name']})",
    ]
    p = doc.add_paragraph("\n".join(meta))
    p.runs[0].font.size = Pt(10.5)

    doc.add_heading("Executive Summary", level=1)
    doc.add_paragraph(report.get("executive_summary", ""))

    table = doc.add_table(rows=1, cols=3)
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    hdr[0].text = "Criterion"
    hdr[1].text = "Level (/8)"
    hdr[2].text = "Words Scored"
    for cid in ("A", "B", "C", "D"):
        c = report["criteria"][cid]
        lvl = c["override_level"] if c.get("override_level") is not None else c["suggested_level"]
        row_c = table.add_row().cells
        row_c[0].text = f"Criterion {cid}: {c['name']}"
        row_c[1].text = f"{lvl} / 8"
        row_c[2].text = str(c.get("word_count", 0))

    for cid in ("A", "B", "C", "D"):
        c = report["criteria"][cid]
        lvl = c["override_level"] if c.get("override_level") is not None else c["suggested_level"]
        doc.add_heading(f"Criterion {cid}: {c['name']} — {lvl}/8", level=1)

        pc = doc.add_paragraph()
        pc.add_run("Teacher Assessment Comment:\n").bold = True
        pc.add_run(c.get("comment", ""))

        if c.get("strengths"):
            doc.add_paragraph("Strengths:", style="List Bullet").runs[0].bold = True
            for s in c["strengths"]:
                doc.add_paragraph(s, style="List Bullet")

        if c.get("missing_evidence"):
            doc.add_paragraph("Missing / Insufficient Evidence:", style="List Bullet").runs[0].bold = True
            for m in c["missing_evidence"]:
                doc.add_paragraph(m, style="List Bullet")

        if c.get("improvements"):
            doc.add_paragraph("Recommended Next Steps:", style="List Bullet").runs[0].bold = True
            for imp in c["improvements"]:
                doc.add_paragraph(imp, style="List Bullet")

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
