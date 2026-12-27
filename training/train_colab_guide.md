# Training Your Own Independent IB Design Model (Free Colab T4 or Local GPU)

Once you have **100–300+ verified examples** in `dataset/ib_design_feedback_train.jsonl`, you can bake your exact grading standard into a small open-weight model (`.gguf`) that runs **100% offline in Ollama at \$0/month**.

> **Tip:** Before fine-tuning, validate your dataset:
> ```bash
> python dataset/validate_dataset.py
> ```

---

## Option A: Free Google Colab (T4 GPU — no local GPU needed)

1. Open [Google Colab](https://colab.research.google.com/) and switch runtime to **GPU → T4**.
2. Upload these 3 files from your project into Colab:
   - `dataset/ib_design_feedback_train.jsonl`
   - `dataset/ib_design_feedback_val.jsonl`
   - `training/finetune_unsloth.py`
3. Run in Cell 1:
   ```bash
   !pip install -q unsloth trl datasets
   ```
4. Run in Cell 2:
   ```bash
   !python finetune_unsloth.py \
     --model unsloth/Qwen2.5-3B-Instruct-bnb-4bit \
     --train ib_design_feedback_train.jsonl \
     --val ib_design_feedback_val.jsonl \
     --epochs 3 \
     --out outputs/ib-design-coach
   ```
5. Download the generated `.gguf` file from `outputs/ib-design-coach/gguf/` (it ends in `.Q4_K_M.gguf`, roughly **2 GB** for a 3B model).

> **Note:** On 64 starter examples, the model will reliably learn the **format, tone, and strand focus**, though real-world grading consistency improves strongly once you add **300–1,000 balanced examples** (including your own anonymized teacher-graded work) across all 16 strands and bands (`1-2`, `3-4`, `5-6`, `7-8`).

---

## Option B: Import Your `.gguf` Into Ollama (Local, Offline, \$0)

1. Rename/copy your downloaded `.gguf` file into `training/ib-design-coach.Q4_K_M.gguf` (or edit `FROM` in `training/Modelfile`).
2. Create the Ollama model:
   ```bash
   ollama create ib-design-coach -f training/Modelfile
   ```
3. Verify it works & benchmark vs base model:
   ```bash
   python training/eval_model.py --model qwen2.5:3b --report training/eval_base.md
   python training/eval_model.py --model ib-design-coach --report training/eval_finetuned.md
   ```
4. Open the **MYP Design Studio** app, switch Feedback Coach to **Local Ollama**, set Model Name to `ib-design-coach`, and click **Analyze & Generate Feedback**.
