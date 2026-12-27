"""Helper to add verified teacher feedback examples to ib_design_feedback_train.jsonl.

Usage:
  Interactive entry:
    python dataset/add_example.py

  Import from CSV (headers: criterion,strand,student_work,band,evidence,gap,next_step,topic):
    python dataset/add_example.py --csv my_teacher_feedback.csv
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
RUBRIC_PATH = BASE_DIR / "rubric.json"
DEFAULT_TRAIN = BASE_DIR / "ib_design_feedback_train.jsonl"


def load_rubric() -> dict:
    with RUBRIC_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def strand_lookup(rubric: dict) -> dict[str, tuple[str, str]]:
    """Map strand id (e.g. 'A.i') -> (criterion label, strand focus)."""
    mapping: dict[str, tuple[str, str]] = {}
    for crit in rubric["criteria"]:
        crit_label = f"{crit['id']} - {crit['name']}"
        for s in crit["strands"]:
            mapping[s["id"]] = (crit_label, f"{s['commandTerm'].lower()}: {s['focus']}")
    return mapping


def build_record(
    rubric: dict,
    lookup: dict[str, tuple[str, str]],
    criterion: str,
    strand: str,
    student_work: str,
    band: str,
    evidence: str,
    gap: str,
    next_step: str,
    topic: str = "",
) -> dict:
    criterion = criterion.strip().upper()
    strand = strand.strip()
    if "." not in strand:
        strand = f"{criterion}.{strand.lower()}"
    if strand not in lookup:
        raise ValueError(f"Unknown strand '{strand}'. Expected values like A.i, B.iv, C.ii, D.iii.")
    if band not in set(rubric["bands"]):
        raise ValueError(f"Invalid band '{band}'. Expected one of {rubric['bands']}.")
    if not student_work.strip():
        raise ValueError("Student work text cannot be empty.")

    crit_label, strand_focus = lookup[strand]
    user_content = (
        f"Criterion: {crit_label}\n"
        f"Strand: {strand} ({strand_focus})\n"
        f"Student Work: {student_work.strip()}"
    )
    assistant_content = (
        f"Suggested Band: {band}\n"
        f"Evidence: {evidence.strip()}\n"
        f"Gap: {gap.strip()}\n"
        f"Next Step: {next_step.strip()}"
    )
    meta = {"criterion": criterion, "strand": strand, "band": band}
    if topic.strip():
        meta["topic"] = topic.strip()

    return {
        "messages": [
            {"role": "system", "content": rubric["system_prompt"]},
            {"role": "user", "content": user_content},
            {"role": "assistant", "content": assistant_content},
        ],
        "meta": meta,
    }


def append_records(out_path: Path, records: list[dict]) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("a", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")


def import_csv(csv_path: Path, out_path: Path) -> int:
    rubric = load_rubric()
    lookup = strand_lookup(rubric)
    required = {"criterion", "strand", "student_work", "band", "evidence", "gap", "next_step"}
    records: list[dict] = []

    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or not required.issubset({f.strip() for f in reader.fieldnames}):
            missing = sorted(required - set(reader.fieldnames or []))
            raise ValueError(f"CSV missing required column(s): {', '.join(missing)}")
        for row_num, row in enumerate(reader, start=2):
            try:
                rec = build_record(
                    rubric=rubric,
                    lookup=lookup,
                    criterion=row["criterion"],
                    strand=row["strand"],
                    student_work=row["student_work"],
                    band=row["band"].strip(),
                    evidence=row["evidence"],
                    gap=row["gap"],
                    next_step=row["next_step"],
                    topic=row.get("topic", ""),
                )
                records.append(rec)
            except ValueError as exc:
                print(f"Skipping row {row_num}: {exc}", file=sys.stderr)

    if records:
        append_records(out_path, records)
        print(f"Appended {len(records)} example(s) to {out_path}")
    else:
        print("No valid rows imported.")
    return 0


def prompt_interactive(out_path: Path) -> int:
    rubric = load_rubric()
    lookup = strand_lookup(rubric)
    print("Add an anonymized IB MYP Design feedback example (Ctrl+C to quit).\n")

    criterion = input("Criterion (A/B/C/D): ").strip().upper()
    strand = input("Strand (i/ii/iii/iv or e.g. A.i): ").strip()
    topic = input("Short project topic (optional, e.g. solar lantern): ").strip()
    print("Paste anonymized student work (end with an empty line):")
    lines = []
    while True:
        line = input()
        if line == "":
            break
        lines.append(line)
    student_work = "\n".join(lines).strip()
    band = input("Suggested Band (0 / 1-2 / 3-4 / 5-6 / 7-8): ").strip()
    evidence = input("Evidence (strictly from the text): ").strip()
    gap = input("Gap (vs strand command term): ").strip()
    next_step = input("Next Step (one concrete action): ").strip()

    rec = build_record(
        rubric=rubric,
        lookup=lookup,
        criterion=criterion,
        strand=strand,
        student_work=student_work,
        band=band,
        evidence=evidence,
        gap=gap,
        next_step=next_step,
        topic=topic,
    )
    append_records(out_path, [rec])
    print(f"\nSaved to {out_path}. Run `python dataset/validate_dataset.py` to check coverage.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Add examples to your IB MYP Design JSONL dataset.")
    parser.add_argument("--csv", type=Path, help="Import examples from a CSV file.")
    parser.add_argument("--out", type=Path, default=DEFAULT_TRAIN, help="Target JSONL file path.")
    args = parser.parse_args()

    try:
        if args.csv:
            return import_csv(args.csv, args.out)
        return prompt_interactive(args.out)
    except (ValueError, FileNotFoundError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nCancelled.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
