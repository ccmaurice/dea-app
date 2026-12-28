(() => {
  "use strict";

  const STORAGE_PORTFOLIO = "ib_design_portfolio_v2";
  const STORAGE_DATASET = "ib_design_collected_jsonl_v1";
  const STORAGE_SETTINGS = "ib_design_coach_settings_v2";

  const RUBRIC = window.IB_RUBRIC;
  const EXEMPLARS = Array.isArray(window.IB_EXEMPLARS) ? window.IB_EXEMPLARS : [];
  const ALL_STRANDS = [];
  RUBRIC.criteria.forEach((c) => c.strands.forEach((s) => ALL_STRANDS.push({ criterion: c, strand: s })));

  function loadJson(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }
  function saveJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { showToast("Browser storage full — export backup or remove a large image."); return false; }
  }

  const state = {
    portfolio: loadJson(STORAGE_PORTFOLIO, { meta: { title: "", mypYear: 5, client: "", context: "", student: "" }, strands: {} }),
    localDataset: loadJson(STORAGE_DATASET, []),
    settings: Object.assign(
      { mode: "auto", commentStyle: "detailed", ollamaUrl: "http://127.0.0.1:11434", ollamaModel: "qwen3:4b" },
      loadJson(STORAGE_SETTINGS, {})
    ),
    activeStrandId: ALL_STRANDS[0].strand.id,
    activeView: "report",
    backendOnline: false,
    ollamaOnline: false,
    lastAssessmentId: null,
    lastGeneratedTemplate: null,
    authToken: localStorage.getItem("ib_design_auth_token_v1") || "",
    currentUser: null,
    authMode: "none", // "local_api" | "supabase" | "setup_required" | "local_preview"
    currentReport: null,
    localReports: loadJson("ib_design_reports_local_v1", []),
    rubricYear: 5,
    rubricCrit: "ALL",
    customClarifications: loadJson("ib_design_custom_clarifications_v1", {}),
  };

  function getStrandEntry(id) {
    if (!state.portfolio.strands[id]) state.portfolio.strands[id] = { text: "", checklist: [], images: [], feedback: null };
    return state.portfolio.strands[id];
  }
  function findStrandMeta(id) { return ALL_STRANDS.find((x) => x.strand.id === id) || ALL_STRANDS[0]; }
  function wordCount(text) { const t = (text || "").trim(); return t ? t.split(/\s+/).length : 0; }
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function persistPortfolio() {
    if (saveJson(STORAGE_PORTFOLIO, state.portfolio)) {
      document.getElementById("saveIndicator").textContent =
        `Saved locally · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    }
  }

  async function apiFetch(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.authToken) headers.Authorization = `Bearer ${state.authToken}`;
    const res = await fetch(path, Object.assign({}, options, { headers }));
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); msg = j.detail || msg; } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  async function downloadAuthedFile(url, fallbackFilename) {
    try {
      const headers = state.authToken ? { Authorization: `Bearer ${state.authToken}` } : {};
      const res = await fetch(url, { headers });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); msg = j.detail || msg; } catch {}
        throw new Error(msg);
      }
      const cd = res.headers.get("Content-Disposition") || "";
      const match = cd.match(/filename="?([^";]+)"?/i);
      const fname = match ? match[1] : fallbackFilename;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      showToast(`Downloaded ${fname}`);
    } catch (err) {
      showToast(`Download failed: ${err.message}`);
    }
  }

  function setAuthTab(tab) {
    const isSignIn = tab === "signin";
    document.getElementById("tabSignIn")?.classList.toggle("active", isSignIn);
    document.getElementById("tabSignUp")?.classList.toggle("active", !isSignIn);
    document.getElementById("authSignInForm")?.classList.toggle("hidden", !isSignIn);
    document.getElementById("authSignUpForm")?.classList.toggle("hidden", isSignIn);
    const errEl = document.getElementById("loginError");
    const okEl = document.getElementById("loginSuccess");
    if (errEl) errEl.textContent = "";
    if (okEl) okEl.textContent = "";
  }

  function showAuthOverlayState(mode) {
    const overlay = document.getElementById("loginOverlay");
    const tabs = document.getElementById("authTabSwitch");
    const signInForm = document.getElementById("authSignInForm");
    const signUpForm = document.getElementById("authSignUpForm");
    const pendingBox = document.getElementById("authPendingBox");
    const setupNotice = document.getElementById("authSetupNotice");
    const localHint = document.getElementById("localLoginHint");
    const errEl = document.getElementById("loginError");
    const okEl = document.getElementById("loginSuccess");
    if (errEl) errEl.textContent = "";
    if (okEl) okEl.textContent = "";

    if (mode === "hidden") {
      overlay.classList.add("hidden");
      return;
    }
    overlay.classList.remove("hidden");
    tabs?.classList.toggle("hidden", mode === "pending" || mode === "setup");
    pendingBox?.classList.toggle("hidden", mode !== "pending");
    setupNotice?.classList.toggle("hidden", mode !== "setup");
    localHint?.classList.toggle("hidden", state.authMode !== "local_api" || mode !== "form");

    if (mode === "form") {
      setAuthTab("signin");
    } else {
      signInForm?.classList.add("hidden");
      signUpForm?.classList.add("hidden");
    }
  }

  function applyRoleUI(user) {
    state.currentUser = user;
    const badge = document.getElementById("activeRoleBadge");
    if (badge) {
      if (user?.role) {
        badge.textContent = user.role;
        badge.className = `role-badge ${user.role}`;
        badge.title = `${user.full_name || user.email} (${user.role})`;
        badge.classList.remove("hidden");
      } else {
        badge.classList.add("hidden");
      }
    }

    const role = user?.role || (state.authMode === "local_preview" ? "admin" : "");
    document.querySelectorAll("[data-roles]").forEach((el) => {
      const allowed = (el.dataset.roles || "").split(",").map((s) => s.trim()).filter(Boolean);
      const ok = !role || allowed.includes(role);
      el.classList.toggle("hidden", !ok);
    });

    const usersTab = document.getElementById("navUsersTab");
    if (usersTab) usersTab.classList.toggle("hidden", role !== "admin");

    const isStudent = role === "student";
    document.querySelectorAll(".view-tab[data-view]").forEach((el) => {
      const v = el.dataset.view;
      if (isStudent) el.classList.toggle("hidden", !["editor", "print"].includes(v));
      else if (v === "admin") el.classList.toggle("hidden", !["admin", "coordinator", "teacher"].includes(role));
      else el.classList.remove("hidden");
    });

    // Ensure non-authorized role never sits on a restricted panel
    if (isStudent && !["editor", "print"].includes(state.activeView)) {
      switchView("editor");
    } else if (role !== "admin" && state.activeView === "users") {
      switchView(isStudent ? "editor" : "report");
    }

    // In Supabase mode, users register via Request Access; hide local password creation form
    const createCard = document.getElementById("adminCreateUserCard");
    if (createCard) createCard.classList.toggle("hidden", state.authMode !== "local_api");

    // Hide teacher grading/dataset buttons for student accounts
    ["btnGenerateFeedback", "btnSaveFeedback", "btnAddToDataset"].forEach((id) => {
      document.getElementById(id)?.classList.toggle("hidden", isStudent);
    });
  }

  async function verifySession() {
    const da = window.DEA_AUTH;
    if (state.backendOnline) {
      state.authMode = "local_api";
      if (!state.authToken) { applyRoleUI(null); showAuthOverlayState("form"); return; }
      try {
        const me = await apiFetch("/api/auth/me");
        applyRoleUI(me.user);
        showAuthOverlayState("hidden");
      } catch {
        state.authToken = "";
        localStorage.removeItem("ib_design_auth_token_v1");
        applyRoleUI(null);
        showAuthOverlayState("form");
      }
      return;
    }

    if (da?.hasSupabaseConfig()) {
      state.authMode = "supabase";
      try {
        const sess = await da.getSupabaseSessionProfile();
        if (!sess) {
          state.authToken = "";
          applyRoleUI(null);
          showAuthOverlayState("form");
          return;
        }
        state.authToken = sess.token;
        if (!sess.user.is_active) {
          applyRoleUI(sess.user);
          showAuthOverlayState("pending");
          return;
        }
        applyRoleUI(sess.user);
        showAuthOverlayState("hidden");
      } catch (err) {
        applyRoleUI(null);
        showAuthOverlayState("form");
        const errEl = document.getElementById("loginError");
        if (errEl) errEl.textContent = err.message;
      }
      return;
    }

    // Online deploy without Supabase configured — refuse to fake client-side passwords
    if (da && !da.isLocalhost() && da.enforceAuthOnline) {
      state.authMode = "setup_required";
      applyRoleUI(null);
      showAuthOverlayState("setup");
      return;
    }

    // Local static file preview only
    state.authMode = "local_preview";
    applyRoleUI(null);
    showAuthOverlayState("hidden");
  }

  async function signOutAll() {
    if (state.authMode === "local_api") {
      try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch {}
    } else if (state.authMode === "supabase" && window.DEA_AUTH) {
      try { await window.DEA_AUTH.sbSignOut(); } catch {}
    }
    state.authToken = "";
    state.currentUser = null;
    localStorage.removeItem("ib_design_auth_token_v1");
    applyRoleUI(null);
    await verifySession();
  }

  async function checkBackend() {
    const dot = document.getElementById("backendDot");
    const txt = document.getElementById("backendStatusText");
    try {
      const h = await apiFetch("/api/health");
      state.backendOnline = true;
      state.ollamaOnline = Boolean(h.ollama?.reachable);
      dot.className = "dot-live online";
      const statusMsg = state.ollamaOnline
        ? `AI Ready (${h.config.chat_model})`
        : `Rubric Mode (Ollama offline)`;
      txt.textContent = statusMsg;
      const topTxt = document.getElementById("topbarStatusText");
      if (topTxt) topTxt.textContent = statusMsg;
      document.getElementById("datasetCountBadge").textContent = h.counts.dataset_examples;
      if (h.config?.chat_model) {
        state.settings.ollamaModel = h.config.chat_model;
        document.getElementById("ollamaModel").value = h.config.chat_model;
      }
      if (h.config?.ollama_url) {
        state.settings.ollamaUrl = h.config.ollama_url;
        document.getElementById("ollamaUrl").value = h.config.ollama_url;
      }
    } catch {
      state.backendOnline = false;
      state.ollamaOnline = false;
      dot.className = "dot-live offline";
      const webReady = Boolean(window.IB_BROWSER_ENGINE?.webllm?.engine);
      const modeMsg = webReady ? `Browser AI (${window.IB_BROWSER_ENGINE.webllm.modelId})` : "Browser Mode (Rubric + WebLLM)";
      txt.textContent = modeMsg;
      const topTxt = document.getElementById("topbarStatusText");
      if (topTxt) topTxt.textContent = modeMsg;
      document.getElementById("datasetCountBadge").textContent = state.localDataset.length + EXEMPLARS.length;
    }
    renderCoachMode();
    await verifySession();
    if ((state.activeView === "report" || state.activeView === "history") && (!state.backendOnline || state.currentUser) && state.currentUser?.role !== "student") {
      renderReportHistory();
    }
  }

  // --- Rendering ---
  function renderSidebar() {
    const nav = document.getElementById("criteriaNav");
    nav.innerHTML = "";
    let draftedCount = 0;
    let totalWords = 0;

    RUBRIC.criteria.forEach((crit) => {
      const group = document.createElement("div");
      const title = document.createElement("div");
      title.className = "crit-group-title";
      title.innerHTML = `<span class="crit-dot" style="background:${crit.color}"></span>Criterion ${crit.id}: ${escapeHtml(crit.shortName)}`;
      group.appendChild(title);

      crit.strands.forEach((s) => {
        const entry = state.portfolio.strands[s.id] || {};
        const wc = wordCount(entry.text);
        totalWords += wc;
        if (wc >= 10) draftedCount++;
        const statusClass = entry.feedback?.band ? "reviewed" : wc >= 10 ? "drafted" : "";
        const btn = document.createElement("button");
        btn.className = `strand-nav-btn${s.id === state.activeStrandId ? " active" : ""}`;
        btn.innerHTML = `
          <span class="strand-status-dot ${statusClass}"></span>
          <span class="strand-nav-label">${escapeHtml(s.id)} ${escapeHtml(s.title)}</span>
          ${entry.feedback?.band ? `<span class="strand-mini-band">${escapeHtml(entry.feedback.band)}</span>` : ""}
        `;
        btn.addEventListener("click", () => {
          state.activeStrandId = s.id;
          switchView("editor");
          renderAll();
        });
        group.appendChild(btn);
      });
      nav.appendChild(group);
    });

    const pct = Math.round((draftedCount / ALL_STRANDS.length) * 100);
    document.getElementById("completionPct").textContent = `${pct}%`;
    document.getElementById("completionBar").style.width = `${pct}%`;
    document.getElementById("totalWordsLabel").textContent = `${totalWords} words · ${draftedCount}/16 strands drafted`;
  }

  function renderProjectMeta() {
    document.getElementById("metaTitle").value = state.portfolio.meta.title || "";
    document.getElementById("metaYear").value = String(state.portfolio.meta.mypYear || 5);
    document.getElementById("metaClient").value = state.portfolio.meta.client || "";
    document.getElementById("metaContext").value = state.portfolio.meta.context || "";
    document.getElementById("metaStudent").value = state.portfolio.meta.student || "";
  }

  function renderActiveStrand() {
    const { criterion, strand } = findStrandMeta(state.activeStrandId);
    const entry = getStrandEntry(strand.id);
    const pill = document.getElementById("strandPill");
    pill.textContent = `Criterion ${criterion.id} — ${criterion.name} (MYP Year ${state.portfolio.meta.mypYear || 5})`;
    pill.style.background = criterion.color;

    document.getElementById("strandTitle").textContent = `${strand.id} — ${strand.title}`;
    document.getElementById("strandCommand").textContent = strand.commandTerm;
    document.getElementById("strandFocus").textContent = strand.focus;
    document.getElementById("strandHint").textContent = strand.promptHint;

    const wc = wordCount(entry.text);
    document.getElementById("strandWords").textContent = `${wc} word${wc === 1 ? "" : "s"}`;
    document.getElementById("strandSavedBand").textContent = entry.feedback?.band ? `Band: ${entry.feedback.band}` : "Unreviewed";

    const editor = document.getElementById("strandEditor");
    if (editor.value !== (entry.text || "")) editor.value = entry.text || "";

    const ul = document.getElementById("strandChecklist");
    ul.innerHTML = "";
    strand.checklist.forEach((item, idx) => {
      const li = document.createElement("li");
      li.innerHTML = `<input type="checkbox" id="chk_${strand.id}_${idx}" ${entry.checklist[idx] ? "checked" : ""} /><label for="chk_${strand.id}_${idx}">${escapeHtml(item)}</label>`;
      li.querySelector("input").addEventListener("change", (e) => { entry.checklist[idx] = e.target.checked; persistPortfolio(); });
      ul.appendChild(li);
    });

    renderImages(entry);

    document.getElementById("bandDescriptorsList").innerHTML = RUBRIC.bands
      .map((b) => `<div class="band-ref-item"><strong>${b}:</strong> ${escapeHtml(strand.bandDescriptors[b] || "")}</div>`)
      .join("");

    const fb = entry.feedback || { band: "", evidence: "", gap: "", nextStep: "", comment: "" };
    document.getElementById("fbBand").value = fb.band || "";
    document.getElementById("fbEvidence").value = fb.evidence || "";
    document.getElementById("fbGap").value = fb.gap || "";
    document.getElementById("fbNextStep").value = fb.nextStep || "";
    document.getElementById("fbFullComment").value = fb.comment || "";
    state.lastAssessmentId = fb.assessmentId || null;

    const idx = ALL_STRANDS.findIndex((x) => x.strand.id === strand.id);
    document.getElementById("btnPrevStrand").disabled = idx <= 0;
    document.getElementById("btnNextStrand").disabled = idx >= ALL_STRANDS.length - 1;
  }

  function renderImages(entry) {
    const grid = document.getElementById("attachmentsGrid");
    grid.innerHTML = "";
    (entry.images || []).forEach((img, i) => {
      const card = document.createElement("div");
      card.className = "attach-card";
      card.innerHTML = `<img src="${img.dataUrl}" alt="${escapeHtml(img.caption || "")}" /><div class="attach-body"><input type="text" value="${escapeHtml(img.caption || "")}" placeholder="Caption…" /><button class="btn btn-ghost btn-sm" type="button">Remove</button></div>`;
      card.querySelector("input").addEventListener("input", (e) => { img.caption = e.target.value; persistPortfolio(); });
      card.querySelector("button").addEventListener("click", () => { entry.images.splice(i, 1); persistPortfolio(); renderImages(entry); });
      grid.appendChild(card);
    });
  }

  function renderCoachMode() {
    document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.settings.mode));
    document.getElementById("ollamaSettings").classList.toggle("hidden", state.settings.mode !== "ollama");
    document.getElementById("commentStyle").value = state.settings.commentStyle || "detailed";
    const modeLabel = state.settings.mode === "offline"
      ? "Offline · $0"
      : state.settings.mode === "ollama"
        ? `Ollama · ${state.settings.ollamaModel}`
        : state.backendOnline
          ? (state.ollamaOnline ? "Auto · Ollama+RAG" : "Auto · Rubric+RAG")
          : "Offline · $0";
    document.getElementById("activeModeLabel").textContent = modeLabel;
  }

  function switchView(viewName) {
    if (!viewName) return;
    const role = state.currentUser?.role || "";
    if (role === "student" && !["editor", "print"].includes(viewName)) {
      showToast("Student accounts can access ePortfolio Builder and Print / PDF only.");
      viewName = "editor";
    }
    if (viewName === "users" && role !== "admin") {
      showToast("Users dashboard is restricted to Admin accounts.");
      viewName = role === "student" ? "editor" : "report";
    }
    state.activeView = viewName;
    // Show full 3-pane studio ONLY on the ePortfolio Builder tab!
    document.body.classList.toggle("simple-mode", viewName !== "editor");
    document.querySelectorAll(".view-tab[data-view], .top-tab[data-view]").forEach((t) => t.classList.toggle("active", t.dataset.view === viewName));
    document.querySelectorAll(".view-panel").forEach((p) => p.classList.toggle("active", p.id === `view-${viewName}`));
    const mm = document.getElementById("moreMenu");
    if (mm) mm.open = false;
    if (viewName === "rubrics") renderRubricsView();
    if (viewName === "history") renderReportHistory();
    if (viewName === "users") renderUsersView();
    if (viewName === "print") renderPrintView();
    if (viewName === "dataset") renderDatasetView();
    if (viewName === "kb") renderKbView();
    if (viewName === "admin") renderAdminView();
  }

  function renderFullReport(rep, overrideFmt = null) {
    state.currentReport = rep;
    const cm = window.IB_COMMENTS;
    const area = document.getElementById("repOutputArea");
    area.classList.remove("hidden");

    const activeFmt = overrideFmt || rep.comment_style || document.getElementById("repStyle")?.value || "table";
    rep.comment_style = activeFmt;
    const studentName = (rep.student_name ?? document.getElementById("repStudentName")?.value ?? "").trim();
    const pronounKey = rep.pronoun || document.getElementById("repPronoun")?.value || "they";
    const pronounWho = pronounKey === "she" ? "She" : pronounKey === "he" ? "He" : "They";

    const pageBanner = rep.page_count === null || rep.page_count === undefined
      ? ""
      : rep.page_limit_ok
        ? `<div class="info-banner alert-ok"><strong>IB Page Compliance:</strong> ${rep.page_count} pages — within the 40-page MYP ePortfolio ceiling.</div>`
        : `<div class="info-banner alert-bad"><strong>IB Page Limit Exceeded:</strong> ${rep.page_count} pages (max 40 assessed pages). Moderators will not mark content past page 40.</div>`;

    const segBanner = rep.segmentation_confidence === "low"
      ? `<div class="info-banner"><strong>Section Split Notice:</strong> Explicit Criterion A–D headings were not detected — please verify each criterion excerpt carefully.</div>`
      : "";

    const levelOf = (cid) => {
      const c = rep.criteria[cid];
      return c.override_level !== null && c.override_level !== undefined ? c.override_level : c.suggested_level;
    };
    const totalNow = ["A", "B", "C", "D"].reduce((sum, cid) => sum + Number(levelOf(cid) || 0), 0);
    const ibGrade = cm ? cm.totalToIBGrade(totalNow) : (rep.ib_grade || Math.max(1, Math.min(7, Math.ceil(totalNow / 4.6))));
    const gradeLabel = cm ? cm.GRADE_LABELS[ibGrade] : "";
    const generalFull = cm ? cm.buildGeneralReportComment(ibGrade, studentName, pronounKey, false) : (rep.general_report || "");
    const generalShort = cm ? cm.buildGeneralReportComment(ibGrade, studentName, pronounKey, true) : (rep.general_report_short || "");

    const formats = [
      ["table", "Table + ManageBac"],
      ["managebac", "ManageBac (1-Line)"],
      ["report17", `IB Report (${ibGrade}/7)`],
      ["short", "Short (2–3 Sentences)"],
      ["detailed", "Detailed (4-Line)"],
      ["moderation", "Moderation"],
    ];

    const formatBar = `
      <div class="format-bar">
        <span class="muted" style="font-size:11.5px;font-weight:700;">Comment format:</span>
        ${formats.map(([key, label]) => `<button type="button" class="fmt-pill${activeFmt === key ? " active" : ""}" data-fmt="${key}">${label}</button>`).join("")}
      </div>`;

    const scorecard = `
      <div class="scorecard-grid">
        ${["A", "B", "C", "D"].map((cid) => {
          const lv = Number(levelOf(cid) || 0);
          return `
          <div class="score-tile" data-crit="${cid}">
            <div class="s-label">Criterion ${cid}</div>
            <div class="s-val">${lv}<span style="font-size:14px;font-weight:600;color:var(--muted);">/8</span></div>
            <div class="score-mini-bar"><div style="width:${Math.round((lv / 8) * 100)}%"></div></div>
          </div>`;
        }).join("")}
        <div class="score-tile total">
          <div class="s-label">Total Score</div>
          <div class="s-val">${totalNow}<span style="font-size:14px;font-weight:600;opacity:0.8;">/${rep.max_total}</span></div>
          <span class="s-grade">IB Grade ${ibGrade}/7</span>
        </div>
      </div>`;

    const report17Card = activeFmt === "report17" || activeFmt === "table" ? `
      <div class="report17-box">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
          <h3 style="margin:0;">General Design Report Comment — IB Level ${ibGrade} (${escapeHtml(gradeLabel)})</h3>
          <div class="row-actions">
            <button type="button" class="copy-btn" data-copy-text="${escapeHtml(generalShort)}">Copy Short</button>
            <button type="button" class="copy-btn" data-copy-text="${escapeHtml(generalFull)}">Copy Full</button>
          </div>
        </div>
        <p style="margin:0 0 8px;font-size:13px;">${escapeHtml(generalFull)}</p>
        <p class="muted" style="margin:0;font-size:12px;"><strong>Short version:</strong> ${escapeHtml(generalShort)}</p>
      </div>` : "";

    const cards = ["A", "B", "C", "D"].map((cid) => {
      const c = rep.criteria[cid];
      const curLvl = levelOf(cid);
      const displayedComment = cm
        ? cm.formatCriterionByStyle(activeFmt, c, studentName, pronounKey)
        : (c.comment || "");
      const mbLine = c.managebac_line || (cm ? cm.formatCriterionByStyle("managebac", c, studentName, pronounKey) : displayedComment);

      const lvlClass = (n) => n <= 2 ? "lvl-low" : n <= 4 ? "lvl-mid" : n <= 6 ? "lvl-good" : "lvl-top";
      const strandTable = (activeFmt === "table" && Array.isArray(c.strand_rows) && c.strand_rows.length)
        ? `<div class="table-wrap"><table class="strand-table">
            <thead><tr><th style="width:74px;">Strand</th><th style="width:68px;">Level</th><th>What ${pronounWho} Did Well</th><th>What Held It Back</th></tr></thead>
            <tbody>
              ${c.strand_rows.map((r) => `<tr><td><strong>${escapeHtml(r.strand)}</strong></td><td><span class="lvl-badge ${lvlClass(r.level)}">${r.level}</span></td><td>${escapeHtml(r.well)}</td><td>${escapeHtml(r.held_back)}</td></tr>`).join("")}
              <tr class="overall-row"><td>Overall</td><td><span class="lvl-badge ${lvlClass(curLvl)}">${curLvl}</span></td><td>${escapeHtml((c.strengths || []).join("; ") || "—")}</td><td>${escapeHtml((c.quality_issues || []).length ? c.quality_issues.join("; ") : ((c.missing_evidence || []).slice(0, 2).join("; ") || "—"))}</td></tr>
            </tbody>
          </table></div>`
        : "";

      return `
        <div class="crit-report-card" data-crit="${cid}">
          <div class="crit-report-head">
            <div>
              <h3>Criterion ${cid}: ${escapeHtml(c.name)}</h3>
              <span class="muted" style="font-size:11.5px;">${c.word_count} words scored · Suggested band: ${escapeHtml(c.suggested_band)}</span>
            </div>
            <div class="row-actions">
              <button type="button" class="copy-btn" data-copy-crit="${cid}">Copy</button>
              <label class="field" style="flex-direction:row; align-items:center; gap:6px;">
                <span>Level</span>
                <select class="rep-lvl-select" data-crit="${cid}">
                  ${[0,1,2,3,4,5,6,7,8].map((n) => `<option value="${n}" ${Number(curLvl) === n ? "selected" : ""}>${n}/8</option>`).join("")}
                </select>
              </label>
            </div>
          </div>
          ${strandTable}
          ${activeFmt === "table" ? `<div class="mb-line"><strong>One-sentence explanation for ManageBac:</strong> ${escapeHtml(mbLine)}</div>` : ""}
          <label class="field">
            <span>${activeFmt === "table" ? "Editable ManageBac / Teacher Comment" : "Teacher Comment (editable)"}</span>
            <textarea class="rep-comment-box" data-crit="${cid}" rows="${activeFmt === "managebac" || activeFmt === "short" ? 2 : 4}">${escapeHtml(activeFmt === "table" ? mbLine : displayedComment)}</textarea>
          </label>
          <div class="report-lists">
            <div><strong>Strengths</strong><ul>${(c.strengths || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("") || "<li>—</li>"}</ul></div>
            <div><strong>Missing / Quality Flags</strong><ul>${[...(c.missing_evidence || []), ...(c.weaknesses || [])].map((m) => `<li>${escapeHtml(m)}</li>`).join("") || "<li>—</li>"}</ul></div>
          </div>
          ${c.rag_sources?.length ? `<div class="muted" style="font-size:11px; margin-top:7px;"><strong>Sources:</strong> ${c.rag_sources.map((s) => escapeHtml(s)).join(" · ")}</div>` : ""}
        </div>`;
    }).join("");

    const authenticityCard = (() => {
      const a = rep.authenticity || (window.IB_RUBRICS_DATA ? window.IB_RUBRICS_DATA.analyzeAuthenticitySignals({
        fullText: ["A","B","C","D"].map((k) => rep.criteria[k]?.excerpt || "").join("\n"),
        sections: { A: rep.criteria.A?.excerpt || "", B: rep.criteria.B?.excerpt || "", C: rep.criteria.C?.excerpt || "", D: rep.criteria.D?.excerpt || "" },
        visualNotes: rep.visual_notes || "",
        pageCount: rep.page_count,
      }) : null);
      if (!a) return "";
      const pillCls = a.status === "Clear" ? "ok" : a.status === "Action Needed" ? "bad" : "";
      return `
        <div class="auth-card">
          <div class="auth-head">
            <h3>Authenticity &amp; Process Signals</h3>
            <span class="auth-pill ${pillCls}">${escapeHtml(a.status)}</span>
          </div>
          <p class="muted" style="font-size:12px;margin:0 0 8px;">${escapeHtml(a.disclaimer)}</p>
          <div class="auth-signals">
            ${(a.signals || []).map((s) => `
              <div class="auth-sig ${escapeHtml(s.level)}">
                <span class="auth-dot"></span>
                <div><strong>${escapeHtml(s.title)}:</strong> ${escapeHtml(s.detail)}</div>
              </div>`).join("")}
          </div>
          ${a.vivaQuestions?.length ? `
            <div class="viva-box">
              <strong>Suggested 60-Second Student Check-In Questions (Verify Ownership):</strong>
              <ul>${a.vivaQuestions.map((q) => `<li>${escapeHtml(q)}</li>`).join("")}</ul>
            </div>` : ""}
        </div>`;
    })();

    const customNote = (state.customClarifications[String(rep.myp_year)] || "").trim();
    const clarificationBanner = customNote
      ? `<div class="info-banner alert-ok"><strong>Your Year ${rep.myp_year} Task-Specific Clarification:</strong> ${escapeHtml(customNote)}</div>`
      : "";

    area.innerHTML = `
      ${pageBanner}
      ${segBanner}
      ${clarificationBanner}
      ${rep.visual_notes ? `<div class="info-banner">${escapeHtml(rep.visual_notes)}</div>` : ""}
      ${scorecard}
      ${formatBar}
      ${report17Card}
      ${authenticityCard}
      <div class="panel-card">
        <label class="field">
          <span>Overall Executive Summary (${rep.teacher_approved ? "Teacher Approved" : "Provisional — Needs Review"})</span>
          <textarea id="repExecSummary" rows="2">${escapeHtml(rep.executive_summary || "")}</textarea>
        </label>
        <div class="row-actions" style="margin-top:10px;">
          <button class="btn btn-primary" id="btnApproveReport">Save Overrides &amp; Approve Report</button>
          <button class="btn btn-accent" id="btnDownloadReportDocx">Download DOCX Report</button>
          <span class="status-text">Engine: ${escapeHtml(rep.engine_mode)} (${escapeHtml(rep.model_name)})</span>
        </div>
      </div>
      ${cards}
    `;

    // Wire instant live format switcher (no re-upload needed!)
    area.querySelectorAll(".fmt-pill").forEach((b) => {
      b.addEventListener("click", () => renderFullReport(rep, b.dataset.fmt));
    });

    // Wire 1-click Copy buttons with visual "Copied ✓" state
    const flashCopied = (btn) => {
      const orig = btn.textContent;
      btn.textContent = "Copied ✓";
      btn.classList.add("copied");
      setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied"); }, 1400);
    };
    area.querySelectorAll("[data-copy-text]").forEach((b) => {
      b.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(b.dataset.copyText); flashCopied(b); showToast("Copied to clipboard!"); }
        catch { showToast("Copy blocked — select and press Ctrl+C."); }
      });
    });
    area.querySelectorAll("[data-copy-crit]").forEach((b) => {
      b.addEventListener("click", async () => {
        const box = area.querySelector(`.rep-comment-box[data-crit="${b.dataset.copyCrit}"]`);
        try { await navigator.clipboard.writeText(box?.value || ""); flashCopied(b); showToast(`Copied Criterion ${b.dataset.copyCrit}!`); }
        catch { showToast("Copy blocked — select and press Ctrl+C."); }
      });
    });

    document.getElementById("btnApproveReport").addEventListener("click", async () => {
      const criteriaPayload = {};
      let newTotal = 0;
      ["A", "B", "C", "D"].forEach((cid) => {
        const lvl = Number(area.querySelector(`.rep-lvl-select[data-crit="${cid}"]`).value);
        const cmt = area.querySelector(`.rep-comment-box[data-crit="${cid}"]`).value.trim();
        criteriaPayload[cid] = { override_level: lvl, comment: cmt };
        newTotal += lvl;
      });
      const execSum = document.getElementById("repExecSummary").value.trim();
      if (state.backendOnline && !String(rep.id).startsWith("local-")) {
        try {
          const updated = await apiFetch(`/api/reports/${rep.id}/override`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ executive_summary: execSum, criteria: criteriaPayload, approve: true }),
          });
          renderFullReport(updated);
          renderReportHistory();
          showToast(`Approved report (${updated.total_level}/32).`);
        } catch (err) { showToast(err.message); }
        return;
      }
      ["A", "B", "C", "D"].forEach((cid) => {
        rep.criteria[cid].override_level = criteriaPayload[cid].override_level;
        rep.criteria[cid].comment = criteriaPayload[cid].comment;
      });
      rep.executive_summary = execSum;
      rep.total_level = newTotal;
      rep.teacher_approved = true;
      const idx = state.localReports.findIndex((r) => r.id === rep.id);
      if (idx >= 0) state.localReports[idx] = rep;
      else state.localReports.unshift(rep);
      saveJson("ib_design_reports_local_v1", state.localReports);
      renderFullReport(rep);
      renderReportHistory();
      showToast(`Approved locally (${newTotal}/32).`);
    });

    const dlBtn = document.getElementById("btnDownloadReportDocx");
    if (dlBtn) {
      dlBtn.textContent = (state.backendOnline && !String(rep.id).startsWith("local-"))
        ? "Download DOCX Report"
        : "Download HTML / PDF Report";
      dlBtn.addEventListener("click", () => {
        if (state.backendOnline && !String(rep.id).startsWith("local-")) {
          downloadAuthedFile(`/api/reports/${encodeURIComponent(rep.id)}/docx`, "assessment-report.docx");
        } else if (window.IB_BROWSER_ENGINE) {
          window.IB_BROWSER_ENGINE.exportReportHtml(rep);
        }
      });
    }
  }

  async function renderReportHistory() {
    const list = document.getElementById("repHistoryList");
    if (!state.backendOnline) {
      if (!state.localReports.length) {
        list.innerHTML = `<div class="empty-state">No browser reports yet — upload a student PDF, DOCX, or TXT on <strong>Assess</strong>. All processing stays private in your browser.</div>`;
        return;
      }
      list.innerHTML = state.localReports.map((r) => `
        <div class="ds-item">
          <div class="ds-item-head">
            <div class="ds-tags">
              <strong>${escapeHtml(r.filename)}</strong>
              <span class="tag tag-band">${r.total_level} / ${r.max_total}</span>
              <span class="tag">Year ${r.myp_year}</span>
              <span class="tag">${r.teacher_approved ? "Approved" : "Draft"}</span>
            </div>
            <div class="row-actions">
              <button class="btn btn-secondary btn-sm" data-open-local="${escapeHtml(r.id)}">Open</button>
              <button class="btn btn-ghost btn-sm" data-dl-local="${escapeHtml(r.id)}">Export</button>
            </div>
          </div>
          <div class="muted" style="font-size:11.5px;">${escapeHtml(r.engine_mode)} · ${escapeHtml(r.created_at)}</div>
        </div>
      `).join("");
      list.querySelectorAll("[data-open-local]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const rep = state.localReports.find((x) => x.id === btn.dataset.openLocal);
          if (rep) { switchView("report"); renderFullReport(rep); }
        });
      });
      list.querySelectorAll("[data-dl-local]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const rep = state.localReports.find((x) => x.id === btn.dataset.dlLocal);
          if (rep && window.IB_BROWSER_ENGINE) window.IB_BROWSER_ENGINE.exportReportHtml(rep);
        });
      });
      return;
    }
    try {
      const data = await apiFetch("/api/reports");
      if (!data.reports.length) {
        list.innerHTML = `<div class="empty-state">No reports yet — upload a student ePortfolio above to generate your first Criterion A–D assessment report.</div>`;
        return;
      }
      list.innerHTML = data.reports.map((r) => `
        <div class="ds-item">
          <div class="ds-item-head">
            <div class="ds-tags">
              <strong>${escapeHtml(r.filename)}</strong>
              <span class="tag tag-band">${r.total_level} / ${r.max_total}</span>
              <span class="tag">Year ${r.myp_year}</span>
              <span class="tag">${r.teacher_approved ? "Approved" : "Draft"}</span>
            </div>
            <div class="row-actions">
              <button class="btn btn-secondary btn-sm" data-open-rep="${escapeHtml(r.id)}">Open</button>
              <button type="button" class="btn btn-ghost btn-sm" data-dl-rep="${escapeHtml(r.id)}">DOCX</button>
            </div>
          </div>
          <div class="muted" style="font-size:11.5px;">${escapeHtml(r.engine_mode)} · ${escapeHtml(r.created_at)}</div>
        </div>
      `).join("");
      list.querySelectorAll("[data-open-rep]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const rep = await apiFetch(`/api/reports/${btn.dataset.openRep}`);
          switchView("report");
          renderFullReport(rep);
          document.getElementById("repOutputArea").scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
      list.querySelectorAll("[data-dl-rep]").forEach((btn) => {
        btn.addEventListener("click", () => {
          downloadAuthedFile(`/api/reports/${encodeURIComponent(btn.dataset.dlRep)}/docx`, "assessment-report.docx");
        });
      });
    } catch (err) {
      list.innerHTML = `<div class="empty-state">Report history error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderRubricsView() {
    const data = window.IB_RUBRICS_DATA?.YEAR_RUBRICS;
    if (!data) return;
    const yr = data[state.rubricYear] || data[5];

    document.querySelectorAll("#rubricYearPills .fmt-pill").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.ryear) === state.rubricYear);
    });
    document.querySelectorAll("#rubricCritPills .fmt-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.rcrit === state.rubricCrit);
    });

    document.getElementById("rubricMetaBanner").innerHTML =
      `<strong>${escapeHtml(yr.label)}</strong> · ${escapeHtml(yr.rigor)} · <strong>Command terms:</strong> ${escapeHtml(yr.commandFocus)}<br/><span class="muted" style="font-size:12.5px;">${escapeHtml(yr.summary)}</span>`;

    const crits = state.rubricCrit === "ALL"
      ? RUBRIC.criteria
      : RUBRIC.criteria.filter((c) => c.id === state.rubricCrit);

    const lvlCls = (b) => b === "0" || b === "1-2" ? "lvl-low" : b === "3-4" ? "lvl-mid" : b === "5-6" ? "lvl-good" : "lvl-top";
    document.getElementById("rubricCardsArea").innerHTML = crits.map((c) => `
      <div class="rubric-card" data-crit="${c.id}">
        <h3>Criterion ${c.id}: ${escapeHtml(c.name)}</h3>
        <div class="table-wrap" style="margin:0;">
          <table class="strand-table">
            <thead><tr><th style="width:78px;">Level</th><th>${escapeHtml(yr.label)} Descriptor (Paraphrased)</th></tr></thead>
            <tbody>
              ${["0", "1-2", "3-4", "5-6", "7-8"].map((b) => `
                <tr>
                  <td><span class="lvl-badge ${lvlCls(b)}">${b}</span></td>
                  <td>${escapeHtml(yr.bands[c.id]?.[b] || "")}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `).join("");

    document.getElementById("rubricCustomNote").value = state.customClarifications[String(state.rubricYear)] || "";
  }

  function renderAll() {
    renderSidebar();
    renderProjectMeta();
    renderActiveStrand();
    renderCoachMode();
    if (state.activeView === "print") renderPrintView();
    if (state.activeView === "dataset") renderDatasetView();
  }

  // --- Print View ---
  function renderPrintView() {
    const includeFb = document.getElementById("chkIncludeFeedbackPrint").checked;
    const meta = state.portfolio.meta;
    let html = `<div class="print-cover"><div class="kicker">IB MYP Design · Year ${meta.mypYear || 5} ePortfolio</div><h1>${escapeHtml(meta.title || "Untitled Design Project")}</h1><div class="print-meta-row"><span><strong>Client / Audience:</strong> ${escapeHtml(meta.client || "—")}</span><span><strong>Global Context:</strong> ${escapeHtml(meta.context || "—")}</span>${meta.student ? `<span><strong>Candidate:</strong> ${escapeHtml(meta.student)}</span>` : ""}</div></div>`;
    RUBRIC.criteria.forEach((crit) => {
      html += `<section class="print-criterion"><h2 style="color:${crit.color}">Criterion ${crit.id}: ${escapeHtml(crit.name)}</h2>`;
      crit.strands.forEach((s) => {
        const e = state.portfolio.strands[s.id] || {};
        html += `<div class="print-strand"><h3><span>${escapeHtml(s.id)} — ${escapeHtml(s.title)}</span>${e.feedback?.band ? `<span>Band: ${escapeHtml(e.feedback.band)}</span>` : ""}</h3><p class="print-body">${e.text?.trim() ? escapeHtml(e.text) : "<em>No response drafted yet.</em>"}</p>`;
        if (e.images?.length) {
          html += `<div class="print-images">${e.images.map((img) => `<figure><img src="${img.dataUrl}" alt="${escapeHtml(img.caption || "")}" />${img.caption ? `<figcaption>${escapeHtml(img.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`;
        }
        if (includeFb && e.feedback && (e.feedback.comment || e.feedback.evidence)) {
          html += `<div class="print-feedback">${escapeHtml(e.feedback.comment || formatFeedbackBlock(e.feedback))}</div>`;
        }
        html += `</div>`;
      });
      html += `</section>`;
    });
    document.getElementById("printDocument").innerHTML = html;
  }

  // --- Offline Fallback Evaluation ---
  function analyzeOffline(criterion, strand, rawText) {
    const text = (rawText || "").trim();
    if (!text) {
      return {
        band: "0", evidence: "No written student evidence entered yet.",
        gap: `Address '${strand.commandTerm}': ${strand.focus}`,
        nextStep: `Start with: ${strand.checklist.slice(0, 2).join("; ")}.`,
        comment: "Suggested Band: 0\nEvidence: No written student evidence entered yet.\nGap: Missing strand evidence.\nNext Step: Draft your response covering the checklist items above.",
      };
    }
    const lower = text.toLowerCase();
    const wc = wordCount(text);
    const hasNum = /\d/.test(text);
    const evHits = strand.signals.evidence.filter((k) => lower.includes(k.toLowerCase()));
    const justHits = strand.signals.justification.filter((k) => lower.includes(k.toLowerCase()));
    const yearScale = Math.max(0.45, (Number(state.portfolio.meta.mypYear || 5) / 5));
    let score = 0;
    if (wc >= Math.round(25 * yearScale)) score += 15;
    if (wc >= Math.round(55 * yearScale)) score += 15;
    if (wc >= Math.round(95 * yearScale)) score += 10;
    if (hasNum) score += 15;
    score += Math.min(evHits.length * 7, 25) + Math.min(justHits.length * 7, 20);
    const band = score >= 82 ? "7-8" : score >= 60 ? "5-6" : score >= 34 ? "3-4" : "1-2";
    const first = text.split(/(?<=[.!?])\s+/)[0].slice(0, 140);
    const evidence = `Draft has ${wc} words starting with: "${first}".` + (evHits.length ? ` Cues: ${[...new Set(evHits)].slice(0, 5).join(", ")}.` : "");
    const gaps = [];
    if (!hasNum) gaps.push("no concrete figures/measurements/targets yet");
    if (justHits.length < 2) gaps.push(`limited justification phrasing for '${strand.commandTerm}'`);
    if (wc < Math.round(45 * yearScale)) gaps.push(`short draft (${wc} words) for MYP Year ${state.portfolio.meta.mypYear || 5}`);
    const gap = gaps.length ? `To reach the next band: ${gaps.join("; ")}.` : "Strong signal coverage — verify all visual evidence and data accuracy.";
    const nextStep = `Focus on: "${strand.checklist[0]}" with measurable detail or direct client/test proof.`;
    const style = state.settings.commentStyle;
    const comment = style === "short"
      ? `Current band indication: ${band}. ${evidence} Next step: ${nextStep}`
      : style === "moderation"
        ? `Suggested band: ${band}. Observed evidence: ${evidence} Gaps: ${gap} Action: ${nextStep}`
        : `Suggested Band: ${band}\nEvidence: ${evidence}\nGap: ${gap}\nNext Step: ${nextStep}`;
    return { band, evidence, gap, nextStep, comment };
  }

  function formatFeedbackBlock(fb) {
    return `Suggested Band: ${fb.band || "1-2"}\nEvidence: ${(fb.evidence || "").trim()}\nGap: ${(fb.gap || "").trim()}\nNext Step: ${(fb.nextStep || "").trim()}`;
  }

  function anonymizeText(text) {
    let clean = (text || "").trim();
    [state.portfolio.meta.student, state.portfolio.meta.client]
      .map((s) => (s || "").trim()).filter((s) => s.length >= 2)
      .forEach((n) => { clean = clean.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[client/student]"); });
    return clean;
  }

  // --- Knowledge Base View ---
  async function renderKbView() {
    const list = document.getElementById("kbDocsList");
    if (!state.backendOnline) {
      list.innerHTML = `<div class="empty-state"><strong>Start the FastAPI backend to manage &amp; search the Knowledge Base.</strong><br/>Run <code>python start_platform.py</code> (after installing <code>requirements.txt</code>).</div>`;
      return;
    }
    try {
      const data = await apiFetch("/api/kb/documents");
      if (!data.documents.length) {
        list.innerHTML = `<div class="empty-state">No knowledge documents indexed yet. Click <strong>Re-index Folder</strong>.</div>`;
        return;
      }
      list.innerHTML = data.documents.map((d) => `
        <div class="ds-item">
          <div class="ds-item-head">
            <div class="ds-tags">
              <strong>${escapeHtml(d.title)}</strong>
              <span class="tag">${escapeHtml(d.category)}</span>
              <span class="tag tag-band">${d.criterion === "all" ? "All Criteria" : "Crit " + escapeHtml(d.criterion)}</span>
              <span class="tag">${escapeHtml(String(d.chunk_count))} chunks</span>
            </div>
            <button class="btn btn-ghost btn-sm" data-del-kb="${escapeHtml(d.id)}">Delete</button>
          </div>
          <div class="muted" style="font-size:11.5px;">Source: ${escapeHtml(d.source_path)}</div>
        </div>
      `).join("");
      list.querySelectorAll("[data-del-kb]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await apiFetch(`/api/kb/documents/${btn.dataset.delKb}`, { method: "DELETE" });
          showToast("Knowledge document removed.");
          renderKbView();
        });
      });
    } catch (err) {
      list.innerHTML = `<div class="empty-state">KB error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // --- Dataset View ---
  async function renderDatasetView() {
    const crit = document.getElementById("filterCriterion").value;
    const band = document.getElementById("filterBand").value;
    const split = document.getElementById("filterSplit").value;
    const list = document.getElementById("datasetList");

    if (state.backendOnline) {
      try {
        const qs = new URLSearchParams();
        if (crit) qs.set("criterion", crit);
        if (band) qs.set("band", band);
        if (split) qs.set("split", split);
        const data = await apiFetch(`/api/dataset?${qs.toString()}`);
        document.getElementById("statCollectedCount").textContent = data.total;
        document.getElementById("statStarterCount").textContent = `${data.by_split.train || 0} / ${data.by_split.val || 0}`;
        document.getElementById("statMilestone").textContent = `${data.total} / 100`;
        document.getElementById("datasetCountBadge").textContent = data.total;
        if (!data.examples.length) { list.innerHTML = `<div class="empty-state">No examples match the selected filters.</div>`; return; }
        list.innerHTML = data.examples.map((ex) => `
          <div class="ds-item">
            <div class="ds-item-head">
              <div class="ds-tags">
                <span class="tag">${escapeHtml(ex.strand)}</span>
                <span class="tag tag-band">Band ${escapeHtml(ex.band)}</span>
                <span class="tag">Y${escapeHtml(String(ex.myp_year))} · ${escapeHtml(ex.split)}</span>
              </div>
              <button class="btn btn-ghost btn-sm" data-del-ds="${escapeHtml(ex.id)}">Delete</button>
            </div>
            <div class="ds-student">${escapeHtml(ex.student_work)}</div>
            <div class="ds-feedback">${escapeHtml(ex.teacher_comment)}</div>
          </div>
        `).join("");
        list.querySelectorAll("[data-del-ds]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            await apiFetch(`/api/dataset/${btn.dataset.delDs}`, { method: "DELETE" });
            showToast("Example deleted.");
            renderDatasetView();
          });
        });
        return;
      } catch {}
    }

    const allLocal = [...state.localDataset, ...EXEMPLARS.map((e) => ({ meta: { criterion: e.criterion, strand: e.strand, band: e.band }, student_work: e.studentWork, teacher_comment: e.feedback }))];
    document.getElementById("statCollectedCount").textContent = allLocal.length;
    document.getElementById("statStarterCount").textContent = `${EXEMPLARS.length} starter`;
    document.getElementById("statMilestone").textContent = `${allLocal.length} / 100`;
    list.innerHTML = state.localDataset.length
      ? state.localDataset.map((d) => `<div class="ds-item"><div class="ds-tags"><span class="tag">${escapeHtml(d.meta?.strand)}</span><span class="tag tag-band">Band ${escapeHtml(d.meta?.band)}</span></div><div class="ds-feedback" style="margin-top:6px;">${escapeHtml(d.messages?.[2]?.content || "")}</div></div>`).join("")
      : `<div class="empty-state">Offline mode active (${EXEMPLARS.length} starter exemplars loaded). Start <code>python start_platform.py</code> for full database dataset management.</div>`;
  }

  // --- Admin Users & Roles Dashboard ---
  async function renderUsersView() {
    const tbody = document.getElementById("adminUsersTbody");
    if (!tbody) return;
    const createCard = document.getElementById("adminCreateUserCard");
    if (createCard) createCard.classList.toggle("hidden", state.authMode !== "local_api");

    if (state.currentUser?.role !== "admin") {
      tbody.innerHTML = `<tr><td colspan="4" class="muted">Admin access required.</td></tr>`;
      return;
    }

    tbody.innerHTML = `<tr><td colspan="4" class="muted">Loading users…</td></tr>`;
    try {
      let users = [];
      if (state.authMode === "local_api") {
        const res = await apiFetch("/api/admin/users");
        users = res.users || [];
      } else if (state.authMode === "supabase" && window.DEA_AUTH) {
        users = await window.DEA_AUTH.sbListUsers();
      } else {
        tbody.innerHTML = `<tr><td colspan="4" class="muted">Connect Supabase or start the local backend to manage users.</td></tr>`;
        return;
      }

      const pending = users.filter((u) => !u.is_active).length;
      const active = users.filter((u) => u.is_active).length;
      document.getElementById("usrTotal").textContent = String(users.length);
      document.getElementById("usrPending").textContent = String(pending);
      document.getElementById("usrActive").textContent = String(active);

      if (!users.length) {
        tbody.innerHTML = `<tr><td colspan="4" class="muted">No users found.</td></tr>`;
        return;
      }

      tbody.innerHTML = users.map((u) => {
        const isSelf = u.id === state.currentUser?.id;
        const statusPill = u.is_active
          ? `<span class="lvl-badge lvl-top">Active</span>`
          : `<span class="lvl-badge lvl-mid">Pending</span>`;
        const canDelete = state.authMode === "local_api" && !isSelf;
        return `
          <tr data-uid="${escapeHtml(u.id)}">
            <td><strong>${escapeHtml(u.full_name || "—")}</strong>${isSelf ? ` <span class="muted">(you)</span>` : ""}<br/><span class="muted" style="font-size:11.5px;">${escapeHtml(u.email)}</span></td>
            <td>
              <select class="usr-role-sel" data-uid="${escapeHtml(u.id)}" ${isSelf ? "disabled" : ""}>
                ${["admin", "coordinator", "teacher", "student"].map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </td>
            <td>${statusPill}</td>
            <td>
              <div class="row-actions">
                ${u.is_active
                  ? (isSelf ? `<span class="muted" style="font-size:11.5px;">Protected</span>` : `<button type="button" class="btn btn-secondary btn-sm usr-toggle-btn" data-uid="${escapeHtml(u.id)}" data-active="0">Disable</button>`)
                  : `<button type="button" class="btn btn-primary btn-sm usr-toggle-btn" data-uid="${escapeHtml(u.id)}" data-active="1">Approve</button>`}
                ${canDelete ? `<button type="button" class="btn btn-ghost btn-sm usr-del-btn" data-uid="${escapeHtml(u.id)}">Delete</button>` : ""}
              </div>
            </td>
          </tr>`;
      }).join("");

      const patchUser = async (uid, patch, okMsg) => {
        try {
          if (state.authMode === "local_api") {
            await apiFetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(patch),
            });
          } else {
            await window.DEA_AUTH.sbUpdateUser(uid, patch);
          }
          showToast(okMsg);
          renderUsersView();
        } catch (err) {
          showToast(err.message);
        }
      };

      tbody.querySelectorAll(".usr-role-sel").forEach((sel) => {
        sel.addEventListener("change", () => patchUser(sel.dataset.uid, { role: sel.value }, `Role updated to ${sel.value}.`));
      });
      tbody.querySelectorAll(".usr-toggle-btn").forEach((btn) => {
        const nextActive = btn.dataset.active === "1";
        btn.addEventListener("click", () => patchUser(btn.dataset.uid, { is_active: nextActive }, nextActive ? "User approved and authorized!" : "User disabled and signed out."));
      });
      tbody.querySelectorAll(".usr-del-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("Permanently delete this user account?")) return;
          try {
            await apiFetch(`/api/admin/users/${encodeURIComponent(btn.dataset.uid)}`, { method: "DELETE" });
            showToast("User deleted.");
            renderUsersView();
          } catch (err) {
            showToast(err.message);
          }
        });
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="muted">Failed to load users: ${escapeHtml(err.message)}</td></tr>`;
    }
  }

  // --- Admin View ---
  async function renderAdminView() {
    if (!state.backendOnline) {
      document.getElementById("admOllamaInfo").textContent = "Backend not running locally. Use Browser AI (WebLLM) above for private on-device AI.";
      if (state.authMode === "supabase" && state.currentUser?.role === "admin" && window.DEA_AUTH) {
        try {
          const logs = await window.DEA_AUTH.sbListAuditLogs();
          document.getElementById("admAuditLogs").innerHTML = logs.length
            ? logs.map((a) => `<div class="log-row"><strong>${escapeHtml(a.action)}</strong> · ${escapeHtml(a.entity_type || "")} (${escapeHtml(a.actor_email || "")})<br/><span class="muted">${escapeHtml(a.created_at)}</span></div>`).join("")
            : `<div class="muted">No Supabase audit entries yet.</div>`;
        } catch {}
      }
      return;
    }
    try {
      const ov = await apiFetch("/api/admin/overview");
      document.getElementById("admKb").textContent = `${ov.counts.kb_documents} / ${ov.counts.kb_chunks}`;
      document.getElementById("admAssess").textContent = `${ov.counts.assessments} (${ov.counts.approved_assessments})`;
      document.getElementById("admDataset").textContent = ov.counts.dataset_examples;
      document.getElementById("admOllamaUrl").value = ov.ollama.endpoint || "http://127.0.0.1:11434";
      document.getElementById("admChatModel").value = ov.active_model;
      document.getElementById("admEmbedModel").value = ov.embed_model;
      document.getElementById("admOllamaInfo").textContent = ov.ollama.reachable
        ? `Ollama CONNECTED · Installed models: ${ov.ollama.models.join(", ") || "none yet — run `ollama pull qwen3:4b`"}`
        : `Ollama UNREACHABLE — Offline Rubric & TF-IDF RAG stay active. Start Ollama with \`ollama serve\`.`;
      document.getElementById("admInferenceLogs").innerHTML = ov.inference_logs.length
        ? ov.inference_logs.map((l) => `<div class="log-row"><strong>${escapeHtml(l.status.toUpperCase())}</strong> · ${escapeHtml(l.model_name)} · ${l.latency_ms}ms<br/><span class="muted">${escapeHtml(l.task_type)} · ${escapeHtml(l.created_at)}</span></div>`).join("")
        : `<div class="muted">No AI inference calls logged yet.</div>`;
      document.getElementById("admAuditLogs").innerHTML = ov.audit_logs.length
        ? ov.audit_logs.map((a) => `<div class="log-row"><strong>${escapeHtml(a.action)}</strong> · ${escapeHtml(a.entity_type)}<br/><span class="muted">${escapeHtml(a.created_at)}</span></div>`).join("")
        : `<div class="muted">No audit entries yet.</div>`;
    } catch (err) {
      document.getElementById("admOllamaInfo").textContent =
        state.currentUser?.role !== "admin"
          ? "Local AI model settings and system audit logs are restricted to Admin accounts."
          : `Admin error: ${err.message}`;
    }
  }

  // --- Generator Preview ---
  function getGenPayload() {
    const entries = {};
    Object.entries(state.portfolio.strands).forEach(([k, v]) => { if (v?.text) entries[k] = v.text; });
    return {
      title: document.getElementById("genTitle").value.trim() || "Untitled MYP Design Project",
      myp_year: Number(document.getElementById("genYear").value || 5),
      theme: document.getElementById("genTheme").value.trim(),
      global_context: state.portfolio.meta.context || "",
      client_audience: document.getElementById("genClient").value.trim(),
      design_brief: document.getElementById("genBrief").value.trim(),
      criteria_ids: Array.from(document.querySelectorAll(".gen-crit:checked")).map((c) => c.value),
      learning_objectives: document.getElementById("genObjectives").value.split("\n").map((s) => s.trim()).filter(Boolean),
      success_criteria: document.getElementById("genSuccess").value.split("\n").map((s) => s.trim()).filter(Boolean),
      student_entries: entries,
    };
  }

  function renderGeneratorPreview(tpl) {
    state.lastGeneratedTemplate = tpl;
    document.getElementById("genPreviewArea").innerHTML = `
      <div class="info-banner"><strong>Integrity Guarantee:</strong> ${escapeHtml(tpl.integrity_notice)}</div>
      ${tpl.criteria.map((c) => `
        <div class="gen-crit-card">
          <h3>Criterion ${escapeHtml(c.id)}: ${escapeHtml(c.name)}</h3>
          ${c.strands.map((s) => `
            <div class="gen-strand">
              <h4>${escapeHtml(s.id)} — ${escapeHtml(s.title)} <span class="muted">(${escapeHtml(s.command_term)})</span></h4>
              <div><span class="gen-tag">Suggested Guidance</span> ${escapeHtml(s.content_blocks.template_prompt)}</div>
              <div class="muted" style="margin-top:4px;"><span class="gen-tag">Student Evidence Slot</span> ${escapeHtml(s.content_blocks.student_evidence)}</div>
            </div>
          `).join("")}
        </div>
      `).join("")}
    `;
  }

  function readResizedImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const maxW = 900, scale = img.width > maxW ? maxW / img.width : 1;
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.78));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  // --- Events ---
  function bindEvents() {
    document.querySelectorAll(".view-tab[data-view], .top-tab[data-view], .more-dropdown button[data-view]").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));

    const btnLogoutTop = document.getElementById("btnLogoutTop");
    if (btnLogoutTop) btnLogoutTop.addEventListener("click", signOutAll);
    document.getElementById("btnPendingSignOut")?.addEventListener("click", signOutAll);
    document.getElementById("tabSignIn")?.addEventListener("click", () => setAuthTab("signin"));
    document.getElementById("tabSignUp")?.addEventListener("click", () => setAuthTab("signup"));

    document.getElementById("btnAdminRefreshUsers")?.addEventListener("click", renderUsersView);
    document.getElementById("btnAdminAddUser")?.addEventListener("click", async () => {
      const full_name = document.getElementById("newUsrName").value.trim();
      const email = document.getElementById("newUsrEmail").value.trim();
      const password = document.getElementById("newUsrPass").value;
      const role = document.getElementById("newUsrRole").value;
      if (!email || password.length < 6) {
        showToast("Enter a valid email and a password of at least 6 characters.");
        return;
      }
      try {
        await apiFetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ full_name, email, password, role, is_active: true }),
        });
        document.getElementById("newUsrName").value = "";
        document.getElementById("newUsrEmail").value = "";
        document.getElementById("newUsrPass").value = "";
        showToast(`Created authorized ${role} account for ${email}.`);
        renderUsersView();
      } catch (err) {
        showToast(err.message);
      }
    });
    const btnHistNew = document.getElementById("btnHistoryNew");
    if (btnHistNew) btnHistNew.addEventListener("click", () => switchView("report"));

    document.querySelectorAll("#rubricYearPills .fmt-pill").forEach((b) => {
      b.addEventListener("click", () => { state.rubricYear = Number(b.dataset.ryear); renderRubricsView(); });
    });
    document.querySelectorAll("#rubricCritPills .fmt-pill").forEach((b) => {
      b.addEventListener("click", () => { state.rubricCrit = b.dataset.rcrit; renderRubricsView(); });
    });
    document.getElementById("btnSaveRubricNote")?.addEventListener("click", () => {
      state.customClarifications[String(state.rubricYear)] = document.getElementById("rubricCustomNote").value.trim();
      saveJson("ib_design_custom_clarifications_v1", state.customClarifications);
      showToast(`Saved Year ${state.rubricYear} clarification!`);
    });
    document.getElementById("btnClearRubricNote")?.addEventListener("click", () => {
      delete state.customClarifications[String(state.rubricYear)];
      document.getElementById("rubricCustomNote").value = "";
      saveJson("ib_design_custom_clarifications_v1", state.customClarifications);
      showToast(`Cleared Year ${state.rubricYear} clarification.`);
    });

    document.getElementById("btnLoginSubmit").addEventListener("click", async () => {
      const errEl = document.getElementById("loginError");
      const okEl = document.getElementById("loginSuccess");
      errEl.textContent = "";
      if (okEl) okEl.textContent = "";
      const email = document.getElementById("loginEmail").value.trim();
      const password = document.getElementById("loginPassword").value;
      try {
        let data;
        if (state.authMode === "supabase" && window.DEA_AUTH) {
          data = await window.DEA_AUTH.sbSignIn(email, password);
          state.authToken = data.token;
          if (!data.user.is_active) {
            applyRoleUI(data.user);
            showAuthOverlayState("pending");
            return;
          }
        } else {
          const res = await fetch("/api/auth/login", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password }),
          });
          data = await res.json();
          if (!res.ok) throw new Error(data.detail || "Login failed");
          state.authToken = data.token;
          localStorage.setItem("ib_design_auth_token_v1", data.token);
        }
        applyRoleUI(data.user);
        showAuthOverlayState("hidden");
        showToast(`Welcome, ${data.user.full_name || data.user.email} (${data.user.role})!`);
        if (data.user.role !== "student" && ["report", "history"].includes(state.activeView)) {
          renderReportHistory();
        }
      } catch (err) {
        errEl.textContent = err.message;
      }
    });

    document.getElementById("loginPassword")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.getElementById("btnLoginSubmit").click();
    });

    document.getElementById("btnRegisterSubmit")?.addEventListener("click", async () => {
      const errEl = document.getElementById("loginError");
      const okEl = document.getElementById("loginSuccess");
      errEl.textContent = "";
      if (okEl) okEl.textContent = "";
      const full_name = document.getElementById("regName").value.trim();
      const email = document.getElementById("regEmail").value.trim();
      const password = document.getElementById("regPassword").value;
      try {
        let msg = "";
        if (state.authMode === "supabase" && window.DEA_AUTH) {
          const res = await window.DEA_AUTH.sbSignUp(email, password, full_name);
          msg = res.message;
          if (res.autoSession) {
            state.authToken = res.token;
            document.getElementById("regPassword").value = "";
            applyRoleUI(res.user);
            showAuthOverlayState("pending");
            showToast(msg);
            return;
          }
        } else {
          const res = await fetch("/api/auth/register", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name, email, password }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || "Request failed");
          msg = data.message;
        }
        document.getElementById("regPassword").value = "";
        if (okEl) okEl.textContent = msg;
      } catch (err) {
        errEl.textContent = err.message;
      }
    });

    document.getElementById("btnLogoutNav").addEventListener("click", signOutAll);

    const repDropzone = document.getElementById("repDropzone");
    const repFileInput = document.getElementById("repFile");
    const repFileChip = document.getElementById("repFileChip");
    const repFileName = document.getElementById("repFileName");
    const repFileClear = document.getElementById("repFileClear");
    const updateFileChip = (f) => {
      const status = document.getElementById("repStatus");
      if (f) {
        const sz = f.size > 1024 * 1024 ? `${(f.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`;
        repFileName.textContent = `${f.name} · ${sz}`;
        repFileChip.classList.remove("hidden");
        status.textContent = `Ready to assess '${f.name}'. Click "Generate Assessment Report".`;
      } else {
        repFileChip.classList.add("hidden");
        status.textContent = "Ready — files stay private and never go to paid AI APIs.";
      }
    };
    repFileInput.addEventListener("change", (e) => updateFileChip(e.target.files?.[0] || null));
    if (repFileClear) {
      repFileClear.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        repFileInput.value = ""; updateFileChip(null);
      });
    }
    if (repDropzone) {
      ["dragenter", "dragover"].forEach((ev) => repDropzone.addEventListener(ev, (e) => {
        e.preventDefault(); repDropzone.classList.add("drag-over");
      }));
      ["dragleave", "drop"].forEach((ev) => repDropzone.addEventListener(ev, (e) => {
        e.preventDefault(); repDropzone.classList.remove("drag-over");
      }));
      repDropzone.addEventListener("drop", (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) {
          const dt = new DataTransfer(); dt.items.add(f);
          repFileInput.files = dt.files; updateFileChip(f);
        }
      });
    }

    // Live-update Student Name / Pronouns on an already-rendered report!
    const refreshLiveReportMeta = () => {
      if (!state.currentReport) return;
      state.currentReport.student_name = (document.getElementById("repStudentName")?.value || "").trim();
      state.currentReport.pronoun = document.getElementById("repPronoun")?.value || "they";
      renderFullReport(state.currentReport, state.currentReport.comment_style);
    };
    document.getElementById("repStudentName")?.addEventListener("input", refreshLiveReportMeta);
    document.getElementById("repPronoun")?.addEventListener("change", refreshLiveReportMeta);

    const btnWebLLM = document.getElementById("btnEnableWebLLM");
    if (btnWebLLM) {
      btnWebLLM.addEventListener("click", async () => {
        const statusEl = document.getElementById("webllmStatusText");
        const barEl = document.getElementById("webllmProgressBar");
        const modelId = document.getElementById("webllmModelSelect").value;
        btnWebLLM.disabled = true;
        btnWebLLM.textContent = "Loading…";
        try {
          await window.IB_BROWSER_ENGINE.webllm.load(modelId, (msg, pct) => {
            statusEl.textContent = msg;
            barEl.style.width = `${Math.max(2, pct)}%`;
          });
          barEl.style.width = "100%";
          statusEl.textContent = `Ready! ${modelId} is cached in your browser and runs 100% locally at $0.`;
          const topTxt = document.getElementById("topbarStatusText");
          if (topTxt && !state.backendOnline) topTxt.textContent = `Browser AI (${modelId})`;
          showToast("Browser AI ready!");
        } catch (err) {
          statusEl.textContent = err.message;
          showToast(err.message);
        } finally {
          btnWebLLM.disabled = false;
          btnWebLLM.textContent = "Enable Browser AI";
        }
      });
    }

    document.getElementById("btnRunFullReport").addEventListener("click", async () => {
      const file = document.getElementById("repFile").files?.[0];
      if (!file) { showToast("Choose a PDF, DOCX, or TXT ePortfolio file first."); return; }
      const btn = document.getElementById("btnRunFullReport");
      const status = document.getElementById("repStatus");
      const modeVal = document.getElementById("repMode").value;
      const mypYear = Number(document.getElementById("repYear").value);
      const commentStyle = document.getElementById("repStyle").value;
      const studentName = (document.getElementById("repStudentName")?.value || "").trim();
      const pronounKey = document.getElementById("repPronoun")?.value || "they";
      const progWrap = document.getElementById("repProgressWrap");
      btn.disabled = true;
      btn.textContent = "Assessing A–D…";
      progWrap?.classList.remove("hidden");

      try {
        let rep;
        const useBrowserEngine = !state.backendOnline || modeVal === "webllm";
        if (useBrowserEngine) {
          const wantWebLLM = modeVal === "webllm" || (modeVal === "auto" && Boolean(window.IB_BROWSER_ENGINE?.webllm?.engine));
          rep = await window.IB_BROWSER_ENGINE.assessFileInBrowser(file, {
            mypYear,
            commentStyle,
            studentName,
            pronounKey,
            useWebLLM: wantWebLLM,
            onStatus: (m) => { status.textContent = m; },
          });
          state.localReports.unshift(rep);
          saveJson("ib_design_reports_local_v1", state.localReports);
        } else {
          status.textContent = modeVal === "offline"
            ? `Uploading & scoring '${file.name}' with offline rubric…`
            : `Uploading & evaluating '${file.name}' across Criteria A–D (may take 30–90 s with local AI)…`;
          const fd = new FormData();
          fd.append("file", file);
          fd.append("myp_year", String(mypYear));
          fd.append("mode", modeVal);
          fd.append("comment_style", commentStyle);
          fd.append("model_override", state.settings.ollamaModel || "");
          rep = await apiFetch("/api/assess/full-eportfolio", { method: "POST", body: fd });
          rep.student_name = studentName;
          rep.pronoun = pronounKey;
          rep.comment_style = commentStyle;
        }

        renderFullReport(rep);
        renderReportHistory();
        const totalWords = ["A", "B", "C", "D"].reduce((acc, k) => acc + (rep.criteria[k]?.word_count || 0), 0);
        status.textContent = totalWords === 0
          ? `Done — NO text could be extracted from '${file.name}' (likely scanned/image-only PDF).`
          : `Completed (${rep.total_level}/32, ${totalWords} words scored) via ${rep.engine_mode}. Review & approve below.`;
        document.getElementById("repOutputArea").scrollIntoView({ behavior: "smooth", block: "start" });
        showToast(totalWords === 0 ? "No text found in document (image-only?)" : `Report ready: ${rep.total_level}/32`);
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
        showToast(`Upload error: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = "Generate Assessment Report";
        progWrap?.classList.add("hidden");
      }
    });

    [["metaTitle", "title"], ["metaClient", "client"], ["metaContext", "context"], ["metaStudent", "student"]].forEach(([id, key]) => {
      document.getElementById(id).addEventListener("input", (e) => { state.portfolio.meta[key] = e.target.value; persistPortfolio(); });
    });
    document.getElementById("metaYear").addEventListener("change", (e) => {
      state.portfolio.meta.mypYear = Number(e.target.value);
      persistPortfolio();
      renderActiveStrand();
    });

    document.getElementById("strandEditor").addEventListener("input", (e) => {
      const entry = getStrandEntry(state.activeStrandId);
      entry.text = e.target.value;
      document.getElementById("strandWords").textContent = `${wordCount(entry.text)} words`;
      persistPortfolio();
      renderSidebar();
    });

    document.getElementById("btnInsertOutline").addEventListener("click", () => {
      const { strand } = findStrandMeta(state.activeStrandId);
      const entry = getStrandEntry(strand.id);
      const tpl = strand.checklist.map((i) => `• ${i}:\n  [Write specific student evidence here]`).join("\n\n");
      entry.text = entry.text.trim() ? `${entry.text.trim()}\n\n${tpl}` : tpl;
      document.getElementById("strandEditor").value = entry.text;
      persistPortfolio(); renderActiveStrand(); renderSidebar();
    });

    document.getElementById("inputExtractFile").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      const banner = document.getElementById("extractBanner");
      if (!state.backendOnline) {
        if (file.name.match(/\.(txt|md|csv)$/i)) {
          const text = await file.text();
          const entry = getStrandEntry(state.activeStrandId);
          entry.text = entry.text.trim() ? `${entry.text.trim()}\n\n${text}` : text;
          persistPortfolio(); renderActiveStrand(); renderSidebar();
          showToast("Text imported locally.");
        } else {
          showToast("Start `python start_platform.py` for PDF/DOCX/image extraction.");
        }
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      try {
        const res = await apiFetch("/api/extract", { method: "POST", body: fd });
        if (res.text) {
          const entry = getStrandEntry(state.activeStrandId);
          entry.text = entry.text.trim() ? `${entry.text.trim()}\n\n${res.text}` : res.text;
          persistPortfolio(); renderActiveStrand(); renderSidebar();
        }
        const notes = [...(res.warnings || []), res.visual_notes].filter(Boolean).join(" ");
        if (notes) { banner.textContent = notes; banner.classList.remove("hidden"); }
        else { banner.classList.add("hidden"); }
        showToast(res.text ? `Extracted text from ${file.name}` : `Processed ${file.name} (review notes above)`);
      } catch (err) {
        showToast(`Extract failed: ${err.message}`);
      }
    });

    document.getElementById("inputAddImage").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      const entry = getStrandEntry(state.activeStrandId);
      for (const f of files) {
        try { entry.images.push({ dataUrl: await readResizedImage(f), caption: f.name.replace(/\.[^.]+$/, "") }); }
        catch { showToast(`Could not read ${f.name}`); }
      }
      e.target.value = ""; persistPortfolio(); renderImages(entry);
    });

    document.getElementById("btnPrevStrand").addEventListener("click", () => {
      const idx = ALL_STRANDS.findIndex((x) => x.strand.id === state.activeStrandId);
      if (idx > 0) { state.activeStrandId = ALL_STRANDS[idx - 1].strand.id; renderAll(); }
    });
    document.getElementById("btnNextStrand").addEventListener("click", () => {
      const idx = ALL_STRANDS.findIndex((x) => x.strand.id === state.activeStrandId);
      if (idx < ALL_STRANDS.length - 1) { state.activeStrandId = ALL_STRANDS[idx + 1].strand.id; renderAll(); }
    });

    document.querySelectorAll(".mode-btn").forEach((b) => b.addEventListener("click", () => {
      state.settings.mode = b.dataset.mode; saveJson(STORAGE_SETTINGS, state.settings); renderCoachMode();
    }));
    document.getElementById("commentStyle").addEventListener("change", (e) => {
      state.settings.commentStyle = e.target.value; saveJson(STORAGE_SETTINGS, state.settings);
    });
    document.getElementById("ollamaUrl").addEventListener("change", (e) => {
      state.settings.ollamaUrl = e.target.value.trim(); saveJson(STORAGE_SETTINGS, state.settings);
    });
    document.getElementById("ollamaModel").addEventListener("change", (e) => {
      state.settings.ollamaModel = e.target.value.trim(); saveJson(STORAGE_SETTINGS, state.settings); renderCoachMode();
    });

    document.getElementById("btnTestOllama").addEventListener("click", async () => {
      const status = document.getElementById("ollamaStatus");
      status.textContent = "Checking…";
      try {
        if (state.backendOnline) {
          const data = await apiFetch("/api/models/config", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ollama_url: state.settings.ollamaUrl, chat_model: state.settings.ollamaModel }),
          });
          status.textContent = data.ollama.reachable ? `OK (${data.ollama.models.length} model(s))` : "Unreachable";
          state.ollamaOnline = Boolean(data.ollama.reachable);
        } else {
          const r = await fetch(state.settings.ollamaUrl.replace(/\/+$/, "") + "/api/tags");
          status.textContent = r.ok ? "Connected" : `HTTP ${r.status}`;
        }
      } catch {
        status.textContent = "Unreachable";
      }
    });

    document.getElementById("btnGenerateFeedback").addEventListener("click", async () => {
      const { criterion, strand } = findStrandMeta(state.activeStrandId);
      const entry = getStrandEntry(strand.id);
      const btn = document.getElementById("btnGenerateFeedback");
      const status = document.getElementById("coachStatus");
      const citeBox = document.getElementById("ragCiteBox");
      btn.disabled = true; btn.textContent = "Evaluating…";

      try {
        if (state.backendOnline) {
          const resp = await apiFetch("/api/assess", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              criterion: criterion.id,
              strand: strand.id,
              student_text: entry.text || "",
              myp_year: Number(state.portfolio.meta.mypYear || 5),
              mode: state.settings.mode,
              comment_style: state.settings.commentStyle,
              model_override: state.settings.ollamaModel || null,
            }),
          });
          const r = resp.result;
          state.lastAssessmentId = resp.assessment_id;
          document.getElementById("fbBand").value = r.suggested_level || "";
          document.getElementById("fbEvidence").value = (r.evidence_found || []).join("\n");
          document.getElementById("fbGap").value = [...(r.missing_evidence || []), ...(r.weaknesses || [])].join("\n");
          document.getElementById("fbNextStep").value = (r.improvements || []).join("\n");
          document.getElementById("fbFullComment").value = r.teacher_comment || "";
          status.textContent = `${resp.engine_mode === "ollama_rag" ? `Ollama (${resp.model_name})` : "Offline rubric"} · RAG: ${resp.rag_mode}`;
          if (resp.rag_sources?.length) {
            citeBox.classList.remove("hidden");
            citeBox.innerHTML = `<strong>KB Sources Retrieved:</strong> ` + resp.rag_sources.map((s) => escapeHtml(s.source_path || s.title)).join(" · ");
          } else {
            citeBox.classList.add("hidden");
          }
        } else {
          const fb = analyzeOffline(criterion, strand, entry.text);
          document.getElementById("fbBand").value = fb.band;
          document.getElementById("fbEvidence").value = fb.evidence;
          document.getElementById("fbGap").value = fb.gap;
          document.getElementById("fbNextStep").value = fb.nextStep;
          document.getElementById("fbFullComment").value = fb.comment;
          status.textContent = "Offline rubric ready (edit to add your voice).";
          citeBox.classList.add("hidden");
        }
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
        showToast("Assessment failed — check Ollama status.");
      } finally {
        btn.disabled = false; btn.textContent = "Assess Evidence & Feedback";
      }
    });

    document.getElementById("btnSaveFeedback").addEventListener("click", async () => {
      const entry = getStrandEntry(state.activeStrandId);
      const fb = {
        band: document.getElementById("fbBand").value,
        evidence: document.getElementById("fbEvidence").value.trim(),
        gap: document.getElementById("fbGap").value.trim(),
        nextStep: document.getElementById("fbNextStep").value.trim(),
        comment: document.getElementById("fbFullComment").value.trim(),
        assessmentId: state.lastAssessmentId,
      };
      entry.feedback = fb;
      persistPortfolio(); renderActiveStrand(); renderSidebar();
      if (state.backendOnline && fb.assessmentId) {
        try {
          await apiFetch(`/api/assessments/${fb.assessmentId}/override`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teacher_override_level: fb.band || "Needs more evidence",
              teacher_comment: fb.comment || formatFeedbackBlock(fb),
              approve: true,
            }),
          });
        } catch {}
      }
      showToast("Feedback approved and saved.");
    });

    document.getElementById("btnAddToDataset").addEventListener("click", async () => {
      const { criterion, strand } = findStrandMeta(state.activeStrandId);
      const entry = getStrandEntry(strand.id);
      const band = document.getElementById("fbBand").value;
      const evidence = document.getElementById("fbEvidence").value.trim();
      const gap = document.getElementById("fbGap").value.trim();
      const nextStep = document.getElementById("fbNextStep").value.trim();
      if (!entry.text?.trim() || !band || band === "Needs more evidence" || !evidence || !gap || !nextStep) {
        showToast("Complete student work, Band (0–8), Evidence, Gap, and Next Step first.");
        return;
      }
      const workText = document.getElementById("chkAnonymize").checked ? anonymizeText(entry.text) : entry.text.trim();
      if (state.backendOnline) {
        try {
          const res = await apiFetch("/api/dataset", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              split: "train", myp_year: Number(state.portfolio.meta.mypYear || 5),
              criterion: criterion.id, strand: strand.id, band,
              student_work: workText, evidence, gap, next_step: nextStep,
              topic: (state.portfolio.meta.title || "").slice(0, 60), approved: true,
            }),
          });
          showToast(res.status === "duplicate" ? "Already exists in dataset." : "Saved approved example to SQLite dataset!");
          checkBackend();
          return;
        } catch (err) {
          showToast(`Dataset error: ${err.message}`);
          return;
        }
      }
      state.localDataset.push({
        messages: [
          { role: "system", content: RUBRIC.system_prompt },
          { role: "user", content: `Criterion: ${criterion.id} - ${criterion.name}\nStrand: ${strand.id}\nStudent Work: ${workText}` },
          { role: "assistant", content: formatFeedbackBlock({ band, evidence, gap, nextStep }) },
        ],
        meta: { criterion: criterion.id, strand: strand.id, band, myp_year: Number(state.portfolio.meta.mypYear || 5) },
      });
      saveJson(STORAGE_DATASET, state.localDataset);
      showToast(`Saved locally (${state.localDataset.length} added).`);
    });

    document.getElementById("btnGenPreview").addEventListener("click", async () => {
      const payload = getGenPayload();
      if (state.backendOnline) {
        try { renderGeneratorPreview(await apiFetch("/api/generate/eportfolio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })); return; }
        catch (err) { showToast(err.message); }
      }
      const tpl = {
        title: payload.title, myp_year: payload.myp_year, integrity_notice: "Template contains scaffolding prompts only — never fabricated student evidence.",
        criteria: RUBRIC.criteria.filter((c) => payload.criteria_ids.includes(c.id)).map((c) => ({
          id: c.id, name: c.name,
          strands: c.strands.map((s) => ({
            id: s.id, title: s.title, command_term: s.commandTerm,
            content_blocks: { template_prompt: `[MYP Year ${payload.myp_year}] ${s.promptHint}`, student_evidence: "[Insert authentic student evidence here.]" },
          })),
        })),
      };
      renderGeneratorPreview(tpl);
    });

    document.getElementById("btnGenLoadEditor").addEventListener("click", () => {
      const p = getGenPayload();
      state.portfolio.meta.title = p.title;
      state.portfolio.meta.mypYear = p.myp_year;
      state.portfolio.meta.client = p.client_audience;
      persistPortfolio(); switchView("editor"); renderAll();
      showToast("Project configuration loaded into ePortfolio editor.");
    });

    document.getElementById("btnGenDocx").addEventListener("click", async () => {
      if (!state.backendOnline) { showToast("Start `python start_platform.py` for DOCX export."); return; }
      try {
        const headers = { "Content-Type": "application/json" };
        if (state.authToken) headers.Authorization = `Bearer ${state.authToken}`;
        const res = await fetch("/api/generate/eportfolio/docx", { method: "POST", headers, body: JSON.stringify(getGenPayload()) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = "myp-design-eportfolio.docx";
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
        showToast("Downloaded formatted DOCX ePortfolio!");
      } catch (err) {
        showToast(`DOCX export error: ${err.message}`);
      }
    });

    document.getElementById("btnKbUpload").addEventListener("click", async () => {
      if (!state.backendOnline) { showToast("Start the FastAPI backend first."); return; }
      const file = document.getElementById("kbFile").files?.[0];
      if (!file) { showToast("Choose a PDF, DOCX, TXT, or MD file."); return; }
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", document.getElementById("kbTitle").value.trim());
      fd.append("category", document.getElementById("kbCategory").value);
      fd.append("criterion", document.getElementById("kbCriterion").value);
      fd.append("myp_year", document.getElementById("kbYear").value);
      try {
        const res = await apiFetch("/api/kb/upload", { method: "POST", body: fd });
        showToast(res.status === "indexed" ? `Indexed ${res.chunk_count} chunk(s) (${res.embedding_mode}).` : `Status: ${res.status}`);
        document.getElementById("kbFile").value = "";
        renderKbView();
      } catch (err) { showToast(err.message); }
    });

    document.getElementById("btnKbReindex").addEventListener("click", async () => {
      if (!state.backendOnline) return;
      const res = await apiFetch("/api/kb/reindex", { method: "POST" });
      showToast(`Indexed ${res.indexed} new doc(s), skipped ${res.skipped} duplicate(s).`);
      renderKbView();
    });

    document.getElementById("btnKbSearch").addEventListener("click", async () => {
      const q = document.getElementById("kbSearchQuery").value.trim();
      const box = document.getElementById("kbSearchResults");
      if (!state.backendOnline || q.length < 2) return;
      const res = await apiFetch("/api/kb/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: q, top_k: 4 }) });
      box.innerHTML = res.results.length
        ? `<div class="status-text">Retrieval mode: <strong>${escapeHtml(res.mode)}</strong></div>` + res.results.map((r) => `<div class="rag-hit"><div class="rag-hit-head"><span>${escapeHtml(r.source_path || r.title)}</span><span>score ${r.score}</span></div><div>${escapeHtml(r.snippet)}</div></div>`).join("")
        : `<div class="muted">No matching passages found.</div>`;
    });

    ["filterCriterion", "filterBand", "filterSplit"].forEach((id) => document.getElementById(id).addEventListener("change", renderDatasetView));
    document.getElementById("btnExportJsonl").addEventListener("click", () => {
      if (state.backendOnline) { downloadAuthedFile("/api/dataset/export?split=train", "ib_design_train.jsonl"); return; }
      if (!state.localDataset.length) { showToast("Collect an example first."); return; }
      downloadFile("my_collected_train.jsonl", state.localDataset.map((r) => JSON.stringify(r)).join("\n") + "\n", "application/x-ndjson");
    });
    document.getElementById("btnExportValJsonl").addEventListener("click", () => {
      if (state.backendOnline) { downloadAuthedFile("/api/dataset/export?split=val", "ib_design_val.jsonl"); }
      else showToast("Start the FastAPI backend to export the validation split.");
    });

    document.getElementById("btnRefreshAdmin").addEventListener("click", renderAdminView);
    document.getElementById("btnSaveModelCfg").addEventListener("click", async () => {
      if (!state.backendOnline) return;
      try {
        await apiFetch("/api/models/config", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ollama_url: document.getElementById("admOllamaUrl").value.trim(),
            chat_model: document.getElementById("admChatModel").value.trim(),
            embed_model: document.getElementById("admEmbedModel").value.trim(),
          }),
        });
        showToast("Model settings saved (no restart required).");
        checkBackend(); renderAdminView();
      } catch (err) { showToast(err.message); }
    });

    document.getElementById("btnExportJson").addEventListener("click", () => {
      downloadFile("ib-design-eportfolio.json", JSON.stringify(state.portfolio, null, 2), "application/json");
    });
    document.getElementById("inputImportJson").addEventListener("change", (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try { const p = JSON.parse(r.result); if (!p.strands) throw new Error(); state.portfolio = p; persistPortfolio(); renderAll(); showToast("Backup loaded."); }
        catch { showToast("Invalid backup JSON."); }
      };
      r.readAsText(f); e.target.value = "";
    });
    document.getElementById("btnLoadSample").addEventListener("click", () => {
      if (!confirm("Replace current draft with a sample MYP Design project?")) return;
      state.portfolio = {
        meta: { title: "Modular Library Desk Organizer", mypYear: 5, client: "Grade 9–10 Exam Students", context: "Personal and cultural expression", student: "" },
        strands: {
          "A.i": { text: "Many students in our school library struggle to keep desks clear during exam week due to tangled charger cables and nowhere to store pens. I surveyed 22 Year 5 students and 17 (77%) reported losing 10–15 minutes per study session organizing gear and relocating for outlets. Existing trays do not manage power cables, so fixing this saves study time and reduces stress.", checklist: [true, true, true, true], images: [], feedback: null },
          "B.i": { text: "Spec 1 (Size): Footprint ≤ 220 × 140 mm to fit standard library booths (ruler test).\nSpec 2 (Cost): Materials under $12 per unit based on supplier tally.\nSpec 3 (Function): Must hold 6 pens, 1 phone at 60°, and route 2 USB-C cables tangle-free (tested with 5 users).", checklist: [true, true, true, false], images: [], feedback: null },
          "D.ii": { text: "Spec 1 (Size ≤ 220 × 140 mm): PASSED — measured 214 × 136 mm.\nSpec 2 (Cost ≤ $12): FAILED — actual cost was $13.80 because of small-batch birch sheets.\nSpec 3 (Function): PARTIAL — held 6 pens and 2 cables cleanly, though 1 thick phone case slipped at 60°.", checklist: [true, true, true, false], images: [], feedback: null },
        },
      };
      state.activeStrandId = "A.i"; persistPortfolio(); switchView("editor"); renderAll();
      showToast("Sample loaded — click Assess Evidence & Feedback!");
    });
    document.getElementById("chkIncludeFeedbackPrint").addEventListener("change", renderPrintView);
    document.getElementById("btnPrintPdf").addEventListener("click", () => window.print());
  }

  bindEvents();
  renderAll();
  checkBackend();
})();
