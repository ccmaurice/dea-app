"""Validate IB MYP Design feedback JSONL datasets (stdlib only).

Usage:
    python dataset/validate_dataset.py
    python dataset/validate_dataset.py --train dataset/ib_design_feedback_train.jsonl --val dataset/ib_design_feedback_val.jsonl
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

VALID_BANDS = {"0", "1-2", "3-4", "5-6", "7-8"}
VALID_CRITERIA = {"A", "B", "C", "D"}
VALID_STRANDS = {
    f"{c}.{s}" for c in VALID_CRITERIA for s in ("i", "ii", "iii", "iv")
}
REQUIRED_FEEDBACK_KEYS = ("Suggested Band:", "Evidence:", "Gap:", "Next Step:")
BAND_RE = re.compile(r"^Suggested Band:\s*(0|1-2|3-4|5-6|7-8)\s*$", re.MULTILINE)


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def load_jsonl(path: Path) -> tuple[list[dict], list[str]]:
    errors: list[str] = []
    rows: list[dict] = []
    if not path.exists():
        return [], [f"File not found: {path}"]

    with path.open("r", encoding="utf-8") as fh:
        for idx, raw in enumerate(fh, start=1):
            line = raw.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as exc:
                errors.append(f"{path.name}:{idx}: Invalid JSON ({exc})")
                continue
            rows.append((idx, obj))  # type: ignore[arg-type]
    return rows, errors


def validate_row(filename: str, line_no: int, obj: object) -> tuple[list[str], dict]:
    errors: list[str] = []
    info: dict = {}

    if not isinstance(obj, dict):
        return [f"{filename}:{line_no}: Row must be a JSON object"], info

    messages = obj.get("messages")
    if not isinstance(messages, list) or len(messages) != 3:
        errors.append(f"{filename}:{line_no}: 'messages' must be a list of 3 objects (system, user, assistant)")
        return errors, info

    roles = [m.get("role") if isinstance(m, dict) else None for m in messages]
    if roles != ["system", "user", "assistant"]:
        errors.append(f"{filename}:{line_no}: Expected roles ['system', 'user', 'assistant'], got {roles}")
        return errors, info

    for m in messages:
        if not isinstance(m.get("content"), str) or not m["content"].strip():
            errors.append(f"{filename}:{line_no}: Empty content for role '{m['role']}'")

    user_text = messages[1]["content"]
    assistant_text = messages[2]["content"]

    for field in ("Criterion:", "Strand:", "Student Work:"):
        if field not in user_text:
            errors.append(f"{filename}:{line_no}: User prompt missing '{field}'")

    for heading in REQUIRED_FEEDBACK_KEYS:
        if heading not in assistant_text:
            errors.append(f"{filename}:{line_no}: Assistant response missing '{heading}'")

    match = BAND_RE.search(assistant_text)
    parsed_band = match.group(1) if match else None
    if not parsed_band:
        errors.append(f"{filename}:{line_no}: Could not parse valid 'Suggested Band:' value")

    meta = obj.get("meta")
    if isinstance(meta, dict):
        crit = meta.get("criterion")
        strand = meta.get("strand")
        band = meta.get("band")
        if crit not in VALID_CRITERIA:
            errors.append(f"{filename}:{line_no}: Invalid meta.criterion '{crit}'")
        if strand not in VALID_STRANDS:
            errors.append(f"{filename}:{line_no}: Invalid meta.strand '{strand}'")
        elif isinstance(crit, str) and not strand.startswith(f"{crit}."):
            errors.append(f"{filename}:{line_no}: meta.strand '{strand}' does not match meta.criterion '{crit}'")
        if band not in VALID_BANDS:
            errors.append(f"{filename}:{line_no}: Invalid meta.band '{band}'")
        elif parsed_band and band != parsed_band:
            errors.append(f"{filename}:{line_no}: meta.band '{band}' != Suggested Band '{parsed_band}'")
        info = {"criterion": crit, "strand": strand, "band": band}
    else:
        # Infer basic info if meta omitted
        crit_m = re.search(r"Criterion:\s*([ABCD])\b", user_text)
        strand_m = re.search(r"Strand:\s*([ABCD]\.(?:i|ii|iii|iv))\b", user_text)
        info = {
            "criterion": crit_m.group(1) if crit_m else "?",
            "strand": strand_m.group(1) if strand_m else "?",
            "band": parsed_band or "?",
        }

    info["hash"] = hashlib.sha256(normalize_text(user_text).encode("utf-8")).hexdigest()[:16]
    return errors, info


def print_coverage(title: str, infos: list[dict], show_strands: bool = False) -> None:
    print(f"\n--- {title} ({len(infos)} examples) ---")
    matrix: dict[str, Counter] = defaultdict(Counter)
    strand_matrix: dict[str, Counter] = defaultdict(Counter)
    strand_counts: Counter = Counter()
    for item in infos:
        matrix[item["criterion"]][item["band"]] += 1
        strand_matrix[item["strand"]][item["band"]] += 1
        strand_counts[item["strand"]] += 1

    bands = ["0", "1-2", "3-4", "5-6", "7-8"]
    header = "Crit  " + "  ".join(f"{b:>4}" for b in bands) + "  Total"
    print(header)
    print("-" * len(header))
    for crit in ("A", "B", "C", "D"):
        row_total = sum(matrix[crit].values())
        cells = "  ".join(f"{matrix[crit][b]:>4}" for b in bands)
        print(f"  {crit}   {cells}  {row_total:>5}")

    if show_strands:
        s_header = "\nStrand  " + "  ".join(f"{b:>4}" for b in bands) + "  Total"
        print(s_header)
        print("-" * (len(s_header) - 1))
        for s in sorted(VALID_STRANDS, key=lambda x: (x[0], ["i", "ii", "iii", "iv"].index(x[2:]))):
            row_total = sum(strand_matrix[s].values())
            cells = "  ".join(f"{strand_matrix[s][b]:>4}" for b in bands)
            print(f"  {s:<5} {cells}  {row_total:>5}")

        gaps = [
            f"{s}:{b}"
            for s in sorted(VALID_STRANDS, key=lambda x: (x[0], ["i", "ii", "iii", "iv"].index(x[2:])))
            for b in ("1-2", "3-4", "5-6", "7-8")
            if strand_matrix[s][b] == 0
        ]
        if gaps:
            print(f"\nEmpty (strand:band) slots ({len(gaps)}): {', '.join(gaps[:16])}{' ...' if len(gaps) > 16 else ''}")
        else:
            print("\nGrid coverage: COMPLETE (all 16 strands × 4 bands populated).")

    missing_strands = sorted(VALID_STRANDS - set(strand_counts.keys()))
    if missing_strands:
        print(f"Missing strands: {', '.join(missing_strands)}")
    else:
        print("Strand coverage: ALL 16 strands covered.")


def main() -> int:
    default_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Validate IB MYP Design JSONL datasets.")
    parser.add_argument("--train", type=Path, default=default_dir / "ib_design_feedback_train.jsonl")
    parser.add_argument("--val", type=Path, default=default_dir / "ib_design_feedback_val.jsonl")
    args = parser.parse_args()

    all_errors: list[str] = []
    train_hashes: set[str] = set()
    train_infos: list[dict] = []
    val_infos: list[dict] = []

    for label, path, infos in (
        ("TRAIN", args.train, train_infos),
        ("VAL", args.val, val_infos),
    ):
        rows, load_errors = load_jsonl(path)
        all_errors.extend(load_errors)
        seen_local: set[str] = set()
        for line_no, obj in rows:  # type: ignore[misc]
            errs, info = validate_row(path.name, line_no, obj)
            all_errors.extend(errs)
            if info:
                h = info["hash"]
                if h in seen_local:
                    all_errors.append(f"{path.name}:{line_no}: Duplicate student prompt inside {label}")
                seen_local.add(h)
                infos.append(info)
                if label == "TRAIN":
                    train_hashes.add(h)
                elif h in train_hashes:
                    all_errors.append(f"{path.name}:{line_no}: Data leakage — prompt also exists in TRAIN set")

    print_coverage("TRAIN COVERAGE", train_infos, show_strands=True)
    print_coverage("VAL COVERAGE", val_infos, show_strands=False)

    if all_errors:
        print(f"\nFAILED with {len(all_errors)} issue(s):")
        for err in all_errors:
            print(f"  - {err}")
        return 1

    print("\nOK — All dataset checks passed with zero errors.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
