/* Client-Side IB MYP Design Assessment Engine (100% Browser — Vercel / GitHub Pages Ready)
 *
 * Works with ZERO backend server and ZERO paid AI APIs:
 *   - PDF extraction + page count (IB 40-page limit check) via lazy-loaded pdf.js
 *   - DOCX extraction via lazy-loaded mammoth.browser.min.js
 *   - TXT / MD extraction natively
 *   - Smart Criterion A–D auto-splitter (recovers preamble text into A, strips copied IB prompts)
 *   - Strict anti-fluff strand-by-strand rubric (0–2 per strand i–iv => 0–8 best-fit, /32 total)
 *   - Optional in-browser Qwen LLM via WebLLM (WebGPU) — runs locally in the teacher's browser!
 *   - Printable / downloadable HTML Assessment Report export
 */
(() => {
  "use strict";

  const MAX_IB_PAGES = 40;
  const PDFJS_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  const PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const MAMMOTH_CDN = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js";

  const loadedScripts = new Set();
  function loadScript(src) {
    if (loadedScripts.has(src)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.onload = () => { loadedScripts.add(src); resolve(); };
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  // --- Client-side file extraction ---
  async function extractFileInBrowser(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const out = { filename: file.name, text: "", page_count: null, visual_notes: "", warnings: [] };

    if (ext === "txt" || ext === "md" || ext === "csv") {
      out.text = (await file.text()).trim();
      return out;
    }

    if (ext === "pdf") {
      await loadScript(PDFJS_CDN);
      const pdfjs = window.pdfjsLib;
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;
      out.page_count = doc.numPages;
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        const lineText = content.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("").trim();
        if (lineText) pages.push(lineText);
      }
      out.text = pages.join("\n\n").trim();
      if (!out.text) {
        out.warnings.push(`PDF has ${doc.numPages} page(s) with no extractable text (likely scanned images).`);
        out.visual_notes = "No embedded text found in PDF — scanned/image-only pages require teacher visual review.";
      } else {
        out.visual_notes = "Drawings, CAD views, and manufacturing photographs inside PDF require teacher visual review.";
      }
      return out;
    }

    if (ext === "docx") {
      await loadScript(MAMMOTH_CDN);
      const buf = await file.arrayBuffer();
      const result = await window.mammoth.extractRawText({ arrayBuffer: buf });
      out.text = (result.value || "").trim();
      out.visual_notes = "Embedded DOCX sketches/photos require teacher visual inspection.";
      return out;
    }

    throw new Error(`Unsupported file type '.${ext}'. Upload PDF, DOCX, TXT, or MD.`);
  }

  // --- Boilerplate stripper & smart Criterion A–D splitter ---
  const CRITERION_PATTERNS = {
    A: [
      /(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*a\b(?:\s*[:\-–—]|\s+inquiring|\s*$)/i,
      /^\s*(?:#+\s*)?a\s*[:\-–—.]?\s*inquiring\s+(?:and|&)\s+analys/i,
      /^\s*(?:#+\s*)?inquiring\s+(?:and|&)\s+analys/i,
      /^\s*(?:#+\s*)?a[.\s-]?1\s*[:\-–—.]\s*(?:explain|need|problem)/i,
    ],
    B: [
      /(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*b\b(?:\s*[:\-–—]|\s+developing|\s*$)/i,
      /^\s*(?:#+\s*)?b\s*[:\-–—.]?\s*developing\s+ideas/i,
      /^\s*(?:#+\s*)?developing\s+ideas\s*$/i,
      /^\s*(?:#+\s*)?b[.\s-]?1\s*[:\-–—.]\s*(?:develop|design\s+spec|success)/i,
    ],
    C: [
      /(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*c\b(?:\s*[:\-–—]|\s+creating|\s*$)/i,
      /^\s*(?:#+\s*)?c\s*[:\-–—.]?\s*creating\s+the\s+solution/i,
      /^\s*(?:#+\s*)?creating\s+the\s+solution\s*$/i,
      /^\s*(?:#+\s*)?c[.\s-]?1\s*[:\-–—.]\s*(?:construct|plan|logical)/i,
    ],
    D: [
      /(?:^|\b)(?:criterion|crit\.?|section|part|task)\s*d\b(?:\s*[:\-–—]|\s+evaluating|\s*$)/i,
      /^\s*(?:#+\s*)?d\s*[:\-–—.]?\s*evaluating/i,
      /^\s*(?:#+\s*)?evaluating\s*$/i,
      /^\s*(?:#+\s*)?d[.\s-]?1\s*[:\-–—.]\s*(?:design|test|evaluate)/i,
    ],
  };

  const BOILERPLATE_RE = /^(?:\[Page\s+\d+\]|criterion\s+[abcd]\s*[:\-–—].*|[abcd][.\s-]?[1-4i]{1,3}\s*[:\-–—]?\s*(?:explain and justify the need|identify and prioriti|analyse a range|develop a detailed design brief|develops? (?:a )?detailed design spec|constructs? a (?:detailed and )?logical plan|demonstrates? excellent technical|follow the plan|fully justify changes|design detailed and relevant testing|critically evaluate|explain how the solution could be improved|explain the impact).*|page\s+\d+\s*(?:of\s*\d+)?)$/i;

  function stripBoilerplate(text) {
    return (text || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !BOILERPLATE_RE.test(l))
      .join("\n")
      .trim();
  }

  function splitIntoCriteria(fullText) {
    const lines = (fullText || "").split(/\r?\n/).filter((l) => !/\.{3,}\s*\d+\s*$/.test(l.trim()));
    const buckets = { A: [], B: [], C: [], D: [] };
    const preamble = [];
    const hits = new Set();
    let current = null;

    for (const line of lines) {
      const s = line.trim();
      let matched = null;
      if (s.length >= 3 && s.length <= 130) {
        for (const cid of ["A", "B", "C", "D"]) {
          if (CRITERION_PATTERNS[cid].some((re) => re.test(s))) { matched = cid; break; }
        }
      }
      if (matched) { current = matched; hits.add(matched); }
      if (current) buckets[current].push(line);
      else if (s) preamble.push(line);
    }

    if (preamble.length && !buckets.A.length && (hits.has("B") || hits.has("C"))) {
      if (preamble.join(" ").split(/\s+/).length >= 25) {
        buckets.A = preamble;
        hits.add("A");
      }
    }

    let conf = hits.size >= 3 ? "high" : hits.size >= 1 ? "medium" : "low";
    if (conf === "low") {
      const kw = {
        A: ["research", "survey", "interview", "existing product", "design brief", "target audience", "client"],
        B: ["specification", "accessfm", "design idea", "sketch", "decision matrix", "orthographic", "wireframe", "cad"],
        C: ["logical plan", "technical skill", "manufactur", "laser", "solder", "sewing", "modification", "changed from"],
        D: ["testing method", "evaluate", "pass", "fail", "improvement", "impact on client", "questionnaire"],
      };
      for (const para of (fullText || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
        const low = para.toLowerCase();
        let best = "A", bestScore = 0;
        for (const cid of ["A", "B", "C", "D"]) {
          const sc = kw[cid].filter((k) => low.includes(k)).length;
          if (sc > bestScore) { bestScore = sc; best = cid; }
        }
        if (bestScore > 0) buckets[best].push(para);
      }
    }

    const sections = {
      A: buckets.A.join("\n").trim(),
      B: buckets.B.join("\n").trim(),
      C: buckets.C.join("\n").trim(),
      D: buckets.D.join("\n").trim(),
    };
    if (!Object.values(sections).some(Boolean) && (fullText || "").trim()) {
      sections.A = fullText.trim();
      conf = "low";
    }
    return { sections, confidence: conf };
  }

  // --- Strict Anti-Fluff Strand-by-Strand Rubric ---
  const STRAND_RULES = {
    A: [
      { id: "A.i", name: "Need for a solution", cues: [/\b\d{1,3}\s*(?:%|percent)\b/i, /\b(?:survey|interview|poll|observed|observation)\b/i, /\b\d+\s*(?:students|users|people|respondents|minutes|hours|times)\b/i, /\b(?:client|target audience|stakeholder)\b/i, /\b(?:justify|consequence|impact|urgent|problem)\b/i] },
      { id: "A.ii", name: "Research plan", cues: [/\bprimary\b/i, /\bsecondary\b/i, /\bpriorit/i, /\b(?:high|medium|low)\s*(?:priority)?\b/i, /\b(?:question|source|method|interview|datasheet|standard)\b/i] },
      { id: "A.iii", name: "Existing products", cues: [/\b(?:product|existing|competitor|app|model)\s*[1-5a-d]?\b/i, /(?:\$|€|£)\s*\d+|\d+\s*(?:mm|cm|g|kg|stars)/i, /\b(?:strength|weakness|advantage|disadvantage|pro|con|limitation)\b/i, /\b(?:takeaway|inspire|adopt|avoid|compare)\b/i, /\b(?:sustainab|recycl|durab|material)\b/i] },
      { id: "A.iv", name: "Design brief", cues: [/\bdesign brief\b/i, /\b(?:intend|aim|will design|will create)\b/i, /\b(?:constraint|budget|deadline|timeline|weeks?|footprint)\b/i, /\b(?:based on|summar|findings?|research showed|therefore)\b/i, /\b(?:client|target audience|user)\b/i] },
    ],
    B: [
      { id: "B.i", name: "Design specification", cues: [/\b(?:spec(?:ification)?|criterion|access\s*fm)\b/i, /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|g|kg|ml|min|sec|s|hours?|%|px|db|n)\b/i, /(?:≤|≥|<=|>=|±|\$|€|£)\s*\d+/i, /\b(?:test|measure|verify|check|scale|gauge)\b/i, /\b(?:safety|environment|cost|size|aesthetics?|function|material)\b/i] },
      { id: "B.ii", name: "Feasible design ideas", cues: [/\b(?:idea|concept|design|option|sketch)\s*(?:1|2|3|4|one|two|three)\b/i, /\b(?:annotat|label|dimension|material|joint|mechanism|layout)\b/i, /\b(?:idea\s*3|concept\s*3|option\s*3|design\s*3|idea\s*4)\b/i, /\b(?:pros?|cons?|strength|weakness|feasible)\b/i, /\b\d+\s*(?:mm|cm|px)\b/i] },
      { id: "B.iii", name: "Chosen design justification", cues: [/\b(?:chosen|selected|final design|i chose|winning)\b/i, /\b(?:matrix|score|weighted|rating|out of|\d+\/\d+)\b/i, /\b(?:trade[- ]?off|compared|whereas|however|outperform)\b/i, /\b(?:client|user|peer|feedback)\b/i, /\b(?:spec(?:ification)?|criteria)\b/i] },
      { id: "B.iv", name: "Planning drawings & requirements", cues: [/\b(?:orthographic|isometric|exploded|cad|wireframe|working drawing|flowchart|diagram)\b/i, /\b(?:scale|1:\d+|tolerance|±\s*\d+)\b/i, /\b(?:cut list|bill of materials|bom|qty|quantity|dimensions?)\b/i, /\b(?:tools?|equipment|software|laser|saw|drill|ppe|safety)\b/i, /\b\d+\s*(?:mm|cm)\s*(?:×|x)\s*\d+/i] },
    ],
    C: [
      { id: "C.i", name: "Logical plan", cues: [/\b(?:step|lesson|day|week|phase)\s*(?:1|2|3|4|5)\b/i, /\b\d+\s*(?:min|minutes|hrs?|hours?|lessons?)\b/i, /\b(?:materials?|tools?|equipment|resources?)\b/i, /\b(?:safety|ppe|goggles|mask|exhaust|quality|check|dry|cure)\b/i, /\b(?:total|efficient|parallel|while)\b/i] },
      { id: "C.ii", name: "Technical skills", cues: [/\b(?:caliper|jig|clamp|tolerance|settings?|speed|power|rpm|layer height|infill|voltage|stitch|needle|code|function|api|css|html|python|javascript)\b/i, /\b\d+(?:\.\d+)?\s*(?:mm|cm|%|°|degrees|px|g|kg)\b/i, /\b(?:accuracy|precision|calibrat|aligned|tested|debug)\b/i, /\b(?:safety|ppe|goggles|guard|ventilation|fume)\b/i, /\b(?:troubleshoot|fixed|solved|refined|finish)\b/i] },
      { id: "C.iii", name: "Follow the plan", cues: [/\b(?:planned|actual)\b/i, /\b(?:variance|behind|ahead|on time|on schedule|delayed)\b/i, /\b(?:completed|finished|step\s*\d)\b/i, /\b(?:functions?|works?|operational|intended|verified)\b/i, /\b(?:photo|fig\.?|figure|screenshot|log)\b/i] },
      { id: "C.iv", name: "Justify changes", cues: [/\b(?:original(?:ly)?|instead|before|after)\b/i, /\b(?:change[ds]?|modif(?:ied|ication)|switched|replaced|widened|adjusted)\b/i, /\b(?:because|reason|due to|failed|cracked|snagged|error)\b/i, /\b(?:impact|effect|cost|weight|time|safety|spec(?:ification)?)\b/i, /\b\d+\s*(?:mm|cm|min|minutes|g|kg|\$|€|£)\b/i] },
    ],
    D: [
      { id: "D.i", name: "Testing methods", cues: [/\b(?:test|trial|protocol)\s*(?:1|2|3|4)?\b/i, /\b(?:participants?|users?|students?|sample|trials?|repeats?)\b/i, /\b(?:stopwatch|ruler|scale|caliper|likert|1[-–]5|1[-–]10|questionnaire|survey)\b/i, /\b(?:quantitative|qualitative|repeatable|fair|control|variable)\b/i, /\b(?:pass|threshold|target|measure)\b/i] },
      { id: "D.ii", name: "Evaluate vs specification", cues: [/\b(?:target|actual|measured|average|mean|result)\b/i, /\b(?:pass(?:ed)?|fail(?:ed)?|partial(?:ly)?|met|exceeded)\b/i, /\b\d+(?:\.\d+)?\s*(?:%|s|sec|min|mm|cm|kg|g|\/\d+)\b/i, /\b(?:because|due to|cause|limitation|shortfall|however|although)\b/i, /\b(?:spec(?:ification)?|criterion)\b/i] },
      { id: "D.iii", name: "Improvements", cues: [/\b(?:improv(?:e|ement)|redesign|upgrade|priority|next time|future)\b/i, /\b(?:replace|add|increase|reduce|modify|switch|chamfer|nest)\b/i, /\b(?:would|expected|estimated|projected|benefit|gain)\b/i, /\b(?:spec|test|failed|feedback|weakness)\b/i, /\b(?:trade[- ]?off|cost|weight|time|durability|re-?test)\b/i] },
      { id: "D.iv", name: "Client/audience impact", cues: [/\b(?:client|audience|user|student|customer|teacher)\b/i, /\b(?:quote|reported|said|feedback|interview|trial)\b/i, /\b(?:before|after|saved|dropped|reduced|increased)\b/i, /\b(?:environment|sustainab|long[- ]?term|social|economic|accessibility|maintenance)\b/i, /\b(?:limitation|drawback|unintended|barrier)\b/i] },
    ],
  };

  function pickEvidenceSentence(clean) {
    const sents = clean.split(/(?<=[.!?])\s+|\n/).map((s) => s.trim()).filter((s) => s.length >= 30);
    const metricSent = sents.find((s) => /\b\d+(?:\.\d+)?\s*(?:%|mm|cm|kg|g|min|sec|hours?|users?|students?|\/|\$|€|£)/i.test(s));
    const chosen = metricSent || sents[0] || "";
    return chosen.length > 165 ? chosen.slice(0, 165) + "…" : chosen;
  }

  function evaluateCriterionStrict(cid, name, rawSection, mypYear, commentStyle, studentName = "", pronounKey = "they") {
    const clean = stripBoilerplate(rawSection);
    const wc = clean ? clean.split(/\s+/).length : 0;
    const cm = window.IB_COMMENTS;
    const qualityIssues = cm ? cm.detectQualityIssues(cid, rawSection) : [];

    if (wc < 10) {
      const emptyRows = STRAND_RULES[cid].map((sr) => ({
        strand: sr.id.replace(".", " "),
        level: 0,
        well: "Not attempted or no readable text extracted",
        held_back: "Missing evidence / image-only page",
      }));
      const mb = cm
        ? cm.buildManageBacSentence({ studentName, pronounKey, cid, overallLevel: 0, strongList: [], gapList: ["no extractable student evidence was detected"] })
        : `Level: 0/8. No extractable student evidence detected for Criterion ${cid}.`;
      return {
        criterion: cid, name, word_count: wc, suggested_level: 0, override_level: null, suggested_band: "0",
        strand_rows: emptyRows, quality_issues: qualityIssues, managebac_line: mb,
        strengths: [], evidence_found: [],
        missing_evidence: [`No extractable student evidence detected for Criterion ${cid}.`],
        weaknesses: ["Section is missing or image-only without embedded text."],
        improvements: [`Ensure Criterion ${cid} includes text covering strands i–iv.`],
        comment: commentStyle === "managebac" || commentStyle === "table" ? mb : `Level: 0/8. ${mb}`,
        rag_sources: ["criterion-" + cid.toLowerCase()],
      };
    }

    let rawTotal = 0;
    const strong = [], weak = [], missing = [], strandRows = [];
    const highThresh = mypYear >= 4 ? 4 : 3;
    const midThresh = mypYear >= 3 ? 2 : 1;

    for (const sr of STRAND_RULES[cid]) {
      const hits = sr.cues.filter((re) => re.test(clean)).length;
      let sLvl = 0, well = "", held = "";
      if (hits >= highThresh) {
        rawTotal += 2.0; sLvl = hits === 5 ? 6 : 5;
        if (cid === "B" || cid === "C") sLvl = Math.min(sLvl, 5); // pending visual check
        strong.push(`${sr.id} (${sr.name})`);
        well = `Clear evidence cues for ${sr.name.toLowerCase()} (${hits}/5 indicators met)`;
        held = (cid === "B" || cid === "C") ? "Verify attached sketches/photos visually for 7–8" : (hits === 5 ? "Nothing significant in text" : "Minor depth needed for top band");
      } else if (hits >= midThresh) {
        rawTotal += 1.25; sLvl = 3;
        weak.push(`${sr.id} (${sr.name}) — partial evidence (${hits}/5 indicators)`);
        well = `Structure present for ${sr.name.toLowerCase()} (${hits}/5 indicators)`;
        held = `Needs stronger quantified proof or clearer justification`;
      } else if (hits === 1) {
        rawTotal += 0.5; sLvl = 2;
        missing.push(`${sr.id} (${sr.name}) — very limited evidence`);
        well = `Brief attempt at ${sr.name.toLowerCase()}`;
        held = `Brief, incomplete, or unevidenced`;
      } else {
        sLvl = 1;
        missing.push(`${sr.id} (${sr.name}) — not evidenced in text`);
        well = `Limited or no text evidence detected`;
        held = `Missing key ${sr.id} evidence`;
      }
      if (qualityIssues.length && sLvl > 2 && (cid === "C" || cid === "D")) {
        sLvl = Math.max(2, sLvl - 1);
        held = `${held}; ${qualityIssues[0]}`;
      }
      strandRows.push({ strand: sr.id.replace(".", " "), level: sLvl, well, held_back: held });
    }

    const metrics = (clean.match(/\b\d+(?:\.\d+)?\s*(?:%|mm|cm|m|g|kg|min|minutes|sec|s|hours?|students?|users?|\/\d+|\$|€|£)/gi) || []).length;
    if (metrics === 0) rawTotal = Math.min(rawTotal, 4.0);
    else if (metrics < 3 && mypYear >= 4) rawTotal = Math.min(rawTotal, 6.0);
    if (qualityIssues.length >= 2) rawTotal = Math.min(rawTotal, 3.0);
    else if (qualityIssues.length === 1 && (cid === "C" || cid === "D")) rawTotal = Math.min(rawTotal, 4.0);
    if ((cid === "B" || cid === "C") && rawTotal > 6.5) rawTotal = 6.0;
    if (wc < 60) rawTotal = Math.min(rawTotal, 4.0);

    const level = Math.max(1, Math.min(8, Math.round(rawTotal)));
    const band = level <= 2 ? "1-2" : level <= 4 ? "3-4" : level <= 6 ? "5-6" : "7-8";
    const ev = pickEvidenceSentence(clean);
    const nextFocus = (missing[0] || weak[0] || "verify diagrams/photos visually before awarding 7–8").split(" —")[0];
    const nextStep = qualityIssues.length
      ? `Remove ${qualityIssues[0]} and add verified evidence for ${nextFocus}.`
      : `Add concrete, data-backed evidence for ${nextFocus}.`;

    const critObj = {
      criterion: cid, name, word_count: wc, suggested_level: level, override_level: null, suggested_band: band,
      strand_rows: strandRows, quality_issues: qualityIssues,
      excerpt: clean.slice(0, 400) + (clean.length > 400 ? "…" : ""),
      strengths: strong.length ? [`Strong evidence cues in: ${strong.join(", ")}.`] : ["Attempts the criterion topic."],
      evidence_found: ev ? [`"${ev}" (${wc} words, ${metrics} metric(s))`] : [],
      missing_evidence: [
        ...qualityIssues,
        ...missing,
        ...((cid === "B" || cid === "C") ? [`Teacher must visually inspect drawings/photos in Criterion ${cid}.`] : []),
      ],
      weaknesses: weak,
      improvements: [nextStep],
      rag_sources: [`criterion-${cid.toLowerCase()} (built-in IB standard)`],
    };

    const mbLine = cm
      ? cm.buildManageBacSentence({
          studentName, pronounKey, cid, overallLevel: level,
          strongList: strandRows.filter((r) => r.level >= 4).map((r) => r.strand),
          gapList: qualityIssues.length ? [...qualityIssues, ...missing.slice(0, 1).map((x) => x.split(" —")[0])] : missing.slice(0, 2).map((x) => x.split(" —")[0]),
        })
      : `Overall Criterion ${cid} level is ${level}.`;
    critObj.managebac_line = mbLine;
    critObj.comment = cm
      ? cm.formatCriterionByStyle(commentStyle, critObj, studentName, pronounKey)
      : mbLine;
    return critObj;
  }

  // --- Optional In-Browser Local AI (WebLLM / WebGPU — $0 forever!) ---
  const webllm = {
    engine: null,
    modelId: null,
    loading: false,
    supported() { return Boolean(navigator.gpu); },
    async load(modelId, onProgress) {
      if (this.engine && this.modelId === modelId) return this.engine;
      if (!navigator.gpu) {
        throw new Error("WebGPU is not available in this browser (use latest Chrome/Edge, or stay on Strict Rubric mode).");
      }
      this.loading = true;
      try {
        const mod = await import("https://esm.run/@mlc-ai/web-llm");
        this.engine = await mod.CreateMLCEngine(modelId, {
          initProgressCallback: (p) => {
            if (typeof onProgress === "function") onProgress(p.text || "Loading model…", Math.round((p.progress || 0) * 100));
          },
        });
        this.modelId = modelId;
        return this.engine;
      } finally {
        this.loading = false;
      }
    },
    async evaluateCriterion(cid, name, rawSection, mypYear, commentStyle) {
      const clean = stripBoilerplate(rawSection);
      if (clean.split(/\s+/).length < 10) return null;
      const snippet = clean.length > 2400 ? clean.slice(0, 1600) + "\n[...]\n" + clean.slice(-700) : clean;
      const styleNote = commentStyle === "short"
        ? "Write teacher_comment in 2 concise sentences."
        : commentStyle === "moderation"
          ? "Write teacher_comment in 3 formal moderation sentences."
          : "Write teacher_comment as 4 lines: Suggested Level:, Evidence:, Gap:, Next Step:.";

      const res = await this.engine.chat.completions.create({
        temperature: 0.2,
        max_tokens: 320,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are an experienced IB MYP Design ePortfolio moderator. Evaluate ONLY documented evidence (never fluff or length). " +
              "Return JSON with keys: suggested_level (integer 0-8), strengths (array), missing_evidence (array), improvements (array), teacher_comment (string). " +
              styleNote,
          },
          {
            role: "user",
            content: `MYP Year ${mypYear} | Criterion ${cid}: ${name}\nStudent Evidence:\n${snippet}`,
          },
        ],
      });
      const txt = res?.choices?.[0]?.message?.content || "{}";
      const p = JSON.parse(txt);
      const lvl = Math.max(0, Math.min(8, Number.parseInt(p.suggested_level, 10) || 0));
      return {
        criterion: cid, name, word_count: clean.split(/\s+/).length,
        suggested_level: lvl, override_level: null,
        suggested_band: lvl === 0 ? "0" : lvl <= 2 ? "1-2" : lvl <= 4 ? "3-4" : lvl <= 6 ? "5-6" : "7-8",
        strengths: Array.isArray(p.strengths) ? p.strengths : [],
        evidence_found: [],
        missing_evidence: Array.isArray(p.missing_evidence) ? p.missing_evidence : [],
        weaknesses: [],
        improvements: Array.isArray(p.improvements) ? p.improvements : [],
        comment: String(p.teacher_comment || ""),
        rag_sources: [`WebLLM (${this.modelId}) · MYP Year ${mypYear}`],
      };
    },
  };

  // --- Full Report Pipeline in Browser ---
  async function assessFileInBrowser(file, { mypYear = 5, commentStyle = "table", studentName = "", pronounKey = "they", useWebLLM = false, onStatus } = {}) {
    if (onStatus) onStatus(`Extracting text from '${file.name}' locally in your browser…`);
    const ext = await extractFileInBrowser(file);
    const { sections, confidence } = splitIntoCriteria(ext.text);
    const pageLimitOk = ext.page_count === null ? null : ext.page_count <= MAX_IB_PAGES;
    const rubric = window.IB_RUBRIC;
    const cm = window.IB_COMMENTS;
    const critNames = Object.fromEntries(rubric.criteria.map((c) => [c.id, c.name]));

    const criteria = {};
    let total = 0;
    let usedWebLLM = false;

    for (const cid of ["A", "B", "C", "D"]) {
      let cRes = null;
      const strictBase = evaluateCriterionStrict(cid, critNames[cid], sections[cid], mypYear, commentStyle, studentName, pronounKey);
      if (useWebLLM && webllm.engine) {
        if (onStatus) onStatus(`Browser AI scoring Criterion ${cid}…`);
        try {
          cRes = await webllm.evaluateCriterion(cid, critNames[cid], sections[cid], mypYear, commentStyle);
          if (cRes) {
            cRes.strand_rows = strictBase.strand_rows;
            cRes.quality_issues = strictBase.quality_issues;
            cRes.managebac_line = cm ? cm.buildManageBacSentence({
              studentName, pronounKey, cid, overallLevel: cRes.suggested_level,
              strongList: strictBase.strand_rows.filter((r) => r.level >= 4).map((r) => r.strand),
              gapList: (cRes.missing_evidence || []).slice(0, 2),
            }) : "";
            if (commentStyle === "managebac" || commentStyle === "table") cRes.comment = cRes.managebac_line;
            usedWebLLM = true;
          }
        } catch {
          cRes = null;
        }
      }
      if (!cRes) cRes = strictBase;
      criteria[cid] = cRes;
      total += cRes.suggested_level;
    }

    const ibGrade = cm ? cm.totalToIBGrade(total) : Math.max(1, Math.min(7, Math.ceil(total / 4.6)));
    const generalReport = cm ? cm.buildGeneralReportComment(ibGrade, studentName, pronounKey, false) : "";
    const generalReportShort = cm ? cm.buildGeneralReportComment(ibGrade, studentName, pronounKey, true) : "";

    const rawLinesCount = (ext.text || "").split(/\r?\n/).filter((l) => l.trim()).length;
    const cleanLinesCount = stripBoilerplate(ext.text).split(/\r?\n/).filter((l) => l.trim()).length;
    const strippedCount = Math.max(0, rawLinesCount - cleanLinesCount);
    const authenticity = window.IB_RUBRICS_DATA?.analyzeAuthenticitySignals({
      fullText: ext.text,
      sections,
      strippedLinesCount: strippedCount,
      visualNotes: ext.visual_notes,
      pageCount: ext.page_count,
    }) || null;

    const mode = usedWebLLM ? "browser_webllm" : "strict_rubric_browser";
    const modelName = usedWebLLM ? webllm.modelId : "strand-rubric-v2 (browser)";
    const summaryParts = [
      `'${file.name}' (MYP Year ${mypYear}) — A: ${criteria.A.suggested_level}/8 · B: ${criteria.B.suggested_level}/8 · C: ${criteria.C.suggested_level}/8 · D: ${criteria.D.suggested_level}/8 (Total: ${total}/32 · IB Grade ${ibGrade}/7).`,
      usedWebLLM ? `Scored 100% locally in your browser using ${webllm.modelId}.` : "Scored with strict strand-by-strand IB rubric in your browser.",
      pageLimitOk === false ? `Warning: ${ext.page_count} pages exceeds the IB 40-page limit!` : "",
      "Verify drawings/photos visually before approving final grades.",
    ].filter(Boolean);

    return {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      filename: file.name,
      student_name: studentName,
      pronoun: pronounKey,
      comment_style: commentStyle,
      myp_year: Number(mypYear),
      page_count: ext.page_count,
      page_limit_ok: pageLimitOk,
      segmentation_confidence: confidence,
      total_level: total,
      max_total: 32,
      ib_grade: ibGrade,
      general_report: generalReport,
      general_report_short: generalReportShort,
      authenticity,
      executive_summary: summaryParts.join(" "),
      criteria,
      visual_notes: [
        pageLimitOk === false ? `COMPLIANCE WARNING: ${ext.page_count} pages exceeds IB's 40-page ePortfolio limit.` : "",
        ext.visual_notes,
        ...(ext.warnings || []),
      ].filter(Boolean).join(" "),
      engine_mode: mode,
      model_name: modelName,
      teacher_approved: false,
      created_at: new Date().toISOString(),
    };
  }

  function exportReportHtml(rep) {
    const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const lvl = (cid) => rep.criteria[cid].override_level ?? rep.criteria[cid].suggested_level;
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Assessment Report - ${esc(rep.filename)}</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;max-width:820px;margin:32px auto;padding:0 20px;color:#1e242b;line-height:1.55}
h1{color:#1d5b4c;border-bottom:2px solid #1d5b4c;padding-bottom:8px}
table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #d9d6cc;padding:8px 10px;text-align:left}th{background:#f5f4ef}
.crit{margin-top:22px;padding:14px 16px;border:1px solid #e1dfd6;border-radius:8px}.comment{white-space:pre-wrap;background:#f5f9f7;padding:10px;border-left:3px solid #1d5b4c;border-radius:4px}
@media print{button{display:none}}</style></head><body>
<button onclick="window.print()" style="float:right;padding:8px 14px;background:#134e41;color:#fff;border:none;border-radius:6px;cursor:pointer">Print / Save as PDF</button>
<div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;">
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="42" height="42" fill="none"><rect x="4" y="4" width="120" height="120" rx="28" fill="#134e41"/><path d="M30 28h28c22 0 37 15 37 36s-15 36-37 36H30V28z" stroke="#ffffff" stroke-width="11" stroke-linejoin="round"/><path d="M51 65l11 11L84 51" stroke="#7af0c6" stroke-width="10.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
  <div>
    <h1 style="margin:0;border:none;padding:0;font-size:22px;">DEA App — IB MYP Design Assessment Report</h1>
    <div style="font-size:12px;color:#61706a;">Design ePortfolio Assessment App by CcMaurice</div>
  </div>
</div>
<hr style="border:none;border-top:2px solid #134e41;margin:8px 0 16px;" />
<p><strong>File:</strong> ${esc(rep.filename)} · <strong>MYP Year:</strong> ${rep.myp_year} · <strong>Total:</strong> ${rep.total_level}/${rep.max_total} · <strong>Status:</strong> ${rep.teacher_approved ? "Teacher Approved" : "Provisional"}</p>
${rep.page_count !== null ? `<p><strong>Page Check:</strong> ${rep.page_count} pages (${rep.page_limit_ok ? "Within IB 40-page limit" : "EXCEEDS 40-page limit!"})</p>` : ""}
<p><strong>Executive Summary:</strong> ${esc(rep.executive_summary)}</p>
<table><tr><th>Criterion</th><th>Level</th><th>Words Scored</th></tr>
${["A","B","C","D"].map((cid) => `<tr><td>Criterion ${cid}: ${esc(rep.criteria[cid].name)}</td><td><strong>${lvl(cid)} / 8</strong></td><td>${rep.criteria[cid].word_count}</td></tr>`).join("")}
</table>
${["A","B","C","D"].map((cid) => {
  const c = rep.criteria[cid];
  const rows = (c.strand_rows || []).map((r) => `<tr><td><strong>${esc(r.strand)}</strong></td><td>${r.level}</td><td>${esc(r.well)}</td><td>${esc(r.held_back)}</td></tr>`).join("");
  const tableHtml = rows ? `<table><tr><th>Strand</th><th>Level</th><th>What ${rep.pronoun === "she" ? "She" : rep.pronoun === "he" ? "He" : "They"} Did Well</th><th>What Held It Back</th></tr>${rows}<tr><td><strong>Overall</strong></td><td><strong>${lvl(cid)}</strong></td><td>${esc((c.strengths || []).join("; ") || "—")}</td><td>${esc((c.quality_issues || []).join("; ") || (c.missing_evidence || []).slice(0,2).join("; ") || "—")}</td></tr></table>` : "";
  return `<div class="crit"><h2>Criterion ${cid}: ${esc(c.name)} — ${lvl(cid)}/8</h2>
  ${tableHtml}
  <div class="comment"><strong>One-sentence explanation for ManageBac:</strong> ${esc(c.managebac_line || c.comment)}</div></div>`;
}).join("")}
${rep.general_report ? `<div class="crit"><h2>General Design Term Report Comment (IB Grade ${rep.ib_grade || ""}/7)</h2><p>${esc(rep.general_report)}</p></div>` : ""}
${rep.authenticity ? `<div class="crit"><h2>Authenticity &amp; Process Signals (${esc(rep.authenticity.status)})</h2><p style="font-size:12px;color:#555;">${esc(rep.authenticity.disclaimer)}</p><ul>${(rep.authenticity.signals || []).map((s) => `<li><strong>${esc(s.title)}:</strong> ${esc(s.detail)}</li>`).join("")}</ul><p><strong>Suggested 60-second student check-in questions:</strong></p><ul>${(rep.authenticity.vivaQuestions || []).map((q) => `<li>${esc(q)}</li>`).join("")}</ul></div>` : ""}
<p style="font-size:11px;color:#666;margin-top:24px">Generated by DEA App (Design ePortfolio Assessment) by CcMaurice · ${esc(rep.engine_mode)} · ${esc(rep.model_name)}. All AI-suggested levels require teacher review.</p>
</body></html>`;
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${rep.filename.replace(/\.[^.]+$/, "")}-assessment-report.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  window.IB_BROWSER_ENGINE = {
    extractFileInBrowser,
    splitIntoCriteria,
    evaluateCriterionStrict,
    assessFileInBrowser,
    exportReportHtml,
    webllm,
  };
})();
