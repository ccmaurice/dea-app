"""Evaluate a local Ollama model on dataset/ib_design_feedback_val.jsonl (stdlib only).

Compare your base model (e.g. qwen2.5:3b) against your fine-tuned model (ib-design-coach):
    python training/eval_model.py --model qwen2.5:3b
    python training/eval_model.py --model ib-design-coach --report training/eval_finetuned.md
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

BAND_ORDER = ["0", "1-2", "3-4", "5-6", "7-8"]
BAND_INDEX = {b: i for i, b in enumerate(BAND_ORDER)}
REQUIRED_KEYS = ("Suggested Band:", "Evidence:", "Gap:", "Next Step:")
BAND_RE = re.compile(r"Suggested Band:\s*(0|1-2|3-4|5-6|7-8)", re.IGNORECASE)


def call_ollama(endpoint: str, model: str, messages: list[dict]) -> str:
    url = endpoint.rstrip("/") + "/api/chat"
    payload = json.dumps(
        {
            "model": model,
            "stream": False,
            "options": {"temperature": 0.2},
            "messages": messages,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data.get("message", {}).get("content", "")


def extract_band(text: str) -> str | None:
    m = BAND_RE.search(text)
    return m.group(1) if m else None


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Evaluate an Ollama model on the held-out val JSONL.")
    parser.add_argument("--model", required=True, help="Ollama model name (e.g. qwen2.5:3b or ib-design-coach).")
    parser.add_argument("--endpoint", default="http://localhost:11434")
    parser.add_argument("--val", type=Path, default=root / "dataset" / "ib_design_feedback_val.jsonl")
    parser.add_argument("--report", type=Path, default=root / "training" / "eval_report.md")
    args = parser.parse_args()

    rows = [json.loads(line) for line in args.val.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not rows:
        print("Validation dataset is empty.", file=sys.stderr)
        return 1

    exact = 0
    within_one = 0
    fmt_ok = 0
    sections: list[str] = []

    print(f"Evaluating '{args.model}' on {len(rows)} validation example(s)...\n")
    for idx, row in enumerate(rows, start=1):
        msgs = row["messages"][:2]  # system + user only
        gold_text = row["messages"][2]["content"]
        gold_band = extract_band(gold_text)
        strand = row.get("meta", {}).get("strand", "?")

        try:
            pred_text = call_ollama(args.endpoint, args.model, msgs)
        except urllib.error.URLError as exc:
            print(f"Failed to connect to Ollama at {args.endpoint}: {exc}", file=sys.stderr)
            print("Make sure Ollama is running (`ollama serve`) and the model is pulled/created.", file=sys.stderr)
            return 1

        pred_band = extract_band(pred_text)
        has_all_keys = all(k in pred_text for k in REQUIRED_KEYS)
        if has_all_keys:
            fmt_ok += 1

        is_exact = pred_band == gold_band
        is_close = (
            pred_band in BAND_INDEX
            and gold_band in BAND_INDEX
            and abs(BAND_INDEX[pred_band] - BAND_INDEX[gold_band]) <= 1
        )
        if is_exact:
            exact += 1
        if is_close:
            within_one += 1

        status = "EXACT" if is_exact else ("CLOSE (±1)" if is_close else "MISS")
        print(f"  [{idx}/{len(rows)}] {strand}: gold={gold_band} | pred={pred_band} | format={'OK' if has_all_keys else 'BAD'} | {status}")
        sections.append(
            f"### {idx}. Strand `{strand}` — Gold `{gold_band}` vs Pred `{pred_band}` ({status})\n\n"
            f"**Format OK:** {has_all_keys}\n\n"
            f"**Model Output:**\n```text\n{pred_text.strip()}\n```\n\n"
            f"**Reference Feedback:**\n```text\n{gold_text.strip()}\n```\n"
        )

    n = len(rows)
    summary = (
        f"# Evaluation Report — `{args.model}`\n\n"
        f"- **Validation Examples:** {n}\n"
        f"- **Format Compliance (all 4 headings):** {fmt_ok}/{n} ({fmt_ok / n:.0%})\n"
        f"- **Exact Band Match:** {exact}/{n} ({exact / n:.0%})\n"
        f"- **Within ±1 Band:** {within_one}/{n} ({within_one / n:.0%})\n\n"
        + "\n---\n\n".join(sections)
    )
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(summary, encoding="utf-8")

    print(f"\nSummary: Format {fmt_ok}/{n}, Exact {exact}/{n}, Within ±1 {within_one}/{n}")
    print(f"Saved detailed report to: {args.report}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
