"""Fine-tune an independent IB MYP Design feedback model using Unsloth QLoRA.

Works on a free Google Colab T4 GPU (16 GB VRAM) or a local NVIDIA GPU.
Exports a quantized .gguf model ready for Ollama ($0 ongoing API cost).

Example:
    python training/finetune_unsloth.py \
        --model unsloth/Qwen2.5-3B-Instruct-bnb-4bit \
        --train dataset/ib_design_feedback_train.jsonl \
        --val dataset/ib_design_feedback_val.jsonl \
        --epochs 3 \
        --out outputs/ib-design-coach
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def load_jsonl_messages(path: Path) -> list[dict]:
    rows = []
    with path.open("r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line:
                continue
            obj = json.loads(line)
            rows.append({"messages": obj["messages"]})
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description="QLoRA fine-tune IB MYP Design coach with Unsloth.")
    parser.add_argument("--model", default="unsloth/Qwen2.5-3B-Instruct-bnb-4bit")
    parser.add_argument("--train", type=Path, default=Path("dataset/ib_design_feedback_train.jsonl"))
    parser.add_argument("--val", type=Path, default=Path("dataset/ib_design_feedback_val.jsonl"))
    parser.add_argument("--out", type=Path, default=Path("outputs/ib-design-coach"))
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--grad-accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=2e-4)
    parser.add_argument("--max-seq-len", type=int, default=2048)
    parser.add_argument("--lora-r", type=int, default=16)
    parser.add_argument("--quant", default="q4_k_m", help="GGUF quantization method for Ollama.")
    parser.add_argument("--skip-gguf", action="store_true", help="Skip GGUF export (save LoRA only).")
    args = parser.parse_args()

    # Imported inside main so --help works without GPU/training libraries installed
    from datasets import Dataset
    from trl import SFTConfig, SFTTrainer
    from unsloth import FastLanguageModel

    print(f"Loading base model: {args.model}")
    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.model,
        max_seq_length=args.max_seq_len,
        load_in_4bit=True,
    )

    model = FastLanguageModel.get_peft_model(
        model,
        r=args.lora_r,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        lora_alpha=args.lora_r,
        lora_dropout=0.0,
        bias="none",
        use_gradient_checkpointing="unsloth",
        random_state=42,
    )

    train_rows = load_jsonl_messages(args.train)
    val_rows = load_jsonl_messages(args.val) if args.val.exists() else []
    print(f"Loaded {len(train_rows)} train examples and {len(val_rows)} val examples.")

    def format_chat(batch: dict) -> dict:
        texts = [
            tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False)
            for msgs in batch["messages"]
        ]
        return {"text": texts}

    train_ds = Dataset.from_list(train_rows).map(format_chat, batched=True)
    val_ds = Dataset.from_list(val_rows).map(format_chat, batched=True) if val_rows else None

    args.out.mkdir(parents=True, exist_ok=True)
    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        args=SFTConfig(
            output_dir=str(args.out / "checkpoints"),
            dataset_text_field="text",
            max_seq_length=args.max_seq_len,
            per_device_train_batch_size=args.batch_size,
            gradient_accumulation_steps=args.grad_accum,
            num_train_epochs=args.epochs,
            learning_rate=args.lr,
            warmup_ratio=0.05,
            lr_scheduler_type="cosine",
            logging_steps=5,
            eval_strategy="epoch" if val_ds else "no",
            save_strategy="epoch",
            bf16=False,
            fp16=True,
            optim="adamw_8bit",
            weight_decay=0.01,
            seed=42,
            report_to="none",
        ),
    )

    trainer.train()

    lora_dir = args.out / "lora_adapter"
    model.save_pretrained(str(lora_dir))
    tokenizer.save_pretrained(str(lora_dir))
    print(f"Saved LoRA adapter to: {lora_dir}")

    if not args.skip_gguf:
        gguf_dir = args.out / "gguf"
        print(f"Exporting quantized GGUF ({args.quant}) to: {gguf_dir}")
        model.save_pretrained_gguf(str(gguf_dir), tokenizer, quantization_method=args.quant)
        print("Done! Copy the .gguf file next to training/Modelfile and run:")
        print("  ollama create ib-design-coach -f training/Modelfile")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
