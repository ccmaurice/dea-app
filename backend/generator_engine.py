"""Structured IB MYP Design ePortfolio Generator (DOCX & JSON template).

Never fabricates student research, photos, testing results, or manufacturing evidence.
Explicitly separates:
  - template_prompt (teacher/AI scaffolding instructions)
  - student_evidence (blank placeholders for authentic student work)
  - teacher_note (assessment focus & checklist)
"""

from __future__ import annotations

import io
from typing import Any

from backend.assessment_engine import load_rubric
from backend.config import MYP_YEAR_PROFILES


def generate_eportfolio_template(
    title: str,
    myp_year: int = 5,
    theme: str = "",
    global_context: str = "",
    design_brief: str = "",
    client_audience: str = "",
    criteria_ids: list[str] | None = None,
    learning_objectives: list[str] | None = None,
    success_criteria: list[str] | None = None,
) -> dict[str, Any]:
    rubric = load_rubric()
    year_profile = MYP_YEAR_PROFILES.get(str(myp_year), MYP_YEAR_PROFILES["5"])
    selected = {c.upper() for c in (criteria_ids or ["A", "B", "C", "D"])}

    criteria_sections = []
    for crit in rubric["criteria"]:
        if crit["id"] not in selected:
            continue
        strands_out = []
        for s in crit["strands"]:
            strands_out.append(
                {
                    "id": s["id"],
                    "title": s["title"],
                    "command_term": s["commandTerm"],
                    "content_blocks": {
                        "template_prompt": (
                            f"[{year_profile['label']} — {year_profile['rigor']}] "
                            f"{s['promptHint']}"
                        ),
                        "student_evidence": "[STUDENT EVIDENCE REQUIRED — Insert your own authentic research, sketches, photos, tables, or reflections here. Do not leave fabricated content.]",
                        "reflection_question": f"How clearly does your evidence for {s['id']} satisfy '{s['commandTerm']}' at the {year_profile['label']} standard?",
                        "evidence_checklist": s["checklist"],
                        "teacher_note": f"Suggested benchmark: {s['bandDescriptors']['5-6']}",
                    },
                }
            )
        criteria_sections.append(
            {
                "id": crit["id"],
                "name": crit["name"],
                "summary": crit["summary"],
                "strands": strands_out,
            }
        )

    return {
        "title": title.strip() or "Untitled MYP Design Project",
        "myp_year": myp_year,
        "year_label": year_profile["label"],
        "theme": theme.strip(),
        "global_context": global_context.strip(),
        "client_audience": client_audience.strip(),
        "design_brief": design_brief.strip(),
        "learning_objectives": [x.strip() for x in (learning_objectives or []) if x.strip()],
        "success_criteria": [x.strip() for x in (success_criteria or []) if x.strip()],
        "integrity_notice": (
            "This template contains structural guidance only. All research findings, drawings, "
            "manufacturing photos, modifications, and testing data must be produced by the student."
        ),
        "criteria": criteria_sections,
    }


def export_template_docx(template: dict[str, Any], student_entries: dict[str, str] | None = None) -> bytes:
    """Build a formatted .docx ePortfolio document using python-docx."""
    from docx import Document
    from docx.shared import Pt, RGBColor

    entries = student_entries or {}
    doc = Document()

    title_p = doc.add_heading(template["title"], level=0)
    for run in title_p.runs:
        run.font.color.rgb = RGBColor(0x1D, 0x5B, 0x4C)

    meta_lines = [
        f"Framework: IB MYP Design — {template['year_label']}",
        f"Theme: {template.get('theme') or '—'}",
        f"Global Context: {template.get('global_context') or '—'}",
        f"Client / Target Audience: {template.get('client_audience') or '—'}",
    ]
    p_meta = doc.add_paragraph("\n".join(meta_lines))
    p_meta.runs[0].font.size = Pt(10.5)

    notice = doc.add_paragraph()
    r = notice.add_run("Academic Integrity Note: " + template["integrity_notice"])
    r.italic = True
    r.font.size = Pt(9.5)
    r.font.color.rgb = RGBColor(0x5D, 0x66, 0x70)

    if template.get("design_brief"):
        doc.add_heading("Teacher / Project Design Brief", level=1)
        doc.add_paragraph(template["design_brief"])

    if template.get("learning_objectives"):
        doc.add_heading("Learning Objectives", level=2)
        for obj in template["learning_objectives"]:
            doc.add_paragraph(obj, style="List Bullet")

    if template.get("success_criteria"):
        doc.add_heading("Project-Specific Success Criteria", level=2)
        for sc in template["success_criteria"]:
            doc.add_paragraph(sc, style="List Bullet")

    for crit in template["criteria"]:
        doc.add_page_break()
        h = doc.add_heading(f"Criterion {crit['id']}: {crit['name']}", level=1)
        for run in h.runs:
            run.font.color.rgb = RGBColor(0x1D, 0x5B, 0x4C)
        doc.add_paragraph(crit["summary"])

        for s in crit["strands"]:
            doc.add_heading(f"{s['id']} — {s['title']} ({s['command_term']})", level=2)
            blocks = s["content_blocks"]

            p_prompt = doc.add_paragraph()
            p_prompt.add_run("Suggested Guidance (remove or keep as reference): ").bold = True
            p_prompt.add_run(blocks["template_prompt"])

            p_ev_label = doc.add_paragraph()
            p_ev_label.add_run("Student Evidence:").bold = True
            student_text = (entries.get(s["id"]) or "").strip()
            doc.add_paragraph(student_text if student_text else blocks["student_evidence"])

            table = doc.add_table(rows=1, cols=2)
            table.style = "Table Grid"
            hdr = table.rows[0].cells
            hdr[0].text = "Done"
            hdr[1].text = "Evidence Checklist Item"
            for item in blocks["evidence_checklist"]:
                row_cells = table.add_row().cells
                row_cells[0].text = "[  ]"
                row_cells[1].text = item

            p_ref = doc.add_paragraph()
            p_ref.add_run("Reflection Prompt: ").bold = True
            p_ref.add_run(blocks["reflection_question"])

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
