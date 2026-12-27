# Deploy IB DESIGN AI to GitHub + Vercel (`$0/month` Forever)

This deployment runs **100% inside each teacher's browser** — no Python server, no paid AI APIs, and **student PDFs never leave the teacher's computer**.

- **PDF / DOCX extraction:** `pdf.js` + `mammoth.js` directly in the browser.
- **Instant scoring:** Built-in strict strand-by-strand IB MYP Design rubric (anti-fluff, 40-page limit check, Criterion A–D `/8` each, `/32` total).
- **Real Local AI (optional, `$0`):** **WebLLM (WebGPU)** downloads a quantized `Qwen2.5-1.5B` or `3B` model directly into the teacher's browser cache once.
- **Reports:** Saved in browser history, editable/approvable, downloadable as clean printable HTML → Save as PDF.

---

## Step 1: Push Safely to GitHub (`.gitignore` Already Protects Student Data!)

> Double-check that `database/*.db` and `storage/` are ignored before committing.

```powershell
git init
git status        # Confirm NO .db files, NO .venv/, NO storage/ appear!
git add .
git commit -m "Initial IB DESIGN AI Vercel-ready release"
git branch -M main
git remote add origin https://github.com/<YOUR-USERNAME>/ib-design-ai.git
git push -u origin main
```

---

## Step 2: Deploy on Vercel (2 Minutes)

1. Go to [vercel.com](https://vercel.com/) → sign in with GitHub → **Add New → Project**.
2. Select your `ib-design-ai` repository.
3. Settings:
   - **Framework Preset:** `Other`
   - **Output Directory:** `app` *(already pre-configured in `vercel.json`!)*
   - **Build Command:** *(leave empty)*
4. Click **Deploy**.

Your app is now live on HTTPS (e.g., `https://ib-design-ai.vercel.app`) for **`$0/month`**! Every future `git push` updates it automatically.

---

## Step 3: Using Browser AI (WebLLM) on the Live Site
1. Open your live Vercel URL in **Chrome or Edge** (WebGPU supported).
2. Go to **Settings → Browser AI (WebLLM)**.
3. Click **Enable Browser AI** (`Qwen2.5-1.5B` is fastest, ~1 GB one-time download; `Qwen2.5-3B` is sharper, ~1.9 GB).
4. Back on **Assess**, choose **Browser AI (WebLLM)** — scoring runs 100% locally on the teacher's laptop at **`$0`**!
5. Older laptops without WebGPU automatically use the **Strict Strand Rubric** with zero errors.
