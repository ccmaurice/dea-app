/* DEA App by CcMaurice — MYP Years 1–5 Rubric Progression & Authenticity Signal Helpers
 * Original paraphrased descriptors (never verbatim copyrighted IB guide text).
 * Authenticity checks flag transparent process/evidence signals — NOT a fake "X% AI" verdict.
 */
(() => {
  "use strict";

  const YEAR_RUBRICS = {
    1: {
      label: "MYP Year 1 (Grade 6)",
      rigor: "Foundational",
      commandFocus: "State · List · Outline",
      summary: "Guided, structured responses with teacher templates, basic labeled sketches, and simple honest reflections.",
      bands: {
        A: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "States the problem vaguely; lists basic ideas to look up with little clarity.",
          "3-4": "Outlines the need and audience; identifies simple research sources and describes 1–2 existing products.",
          "5-6": "Describes the problem and simple research plan; compares 2 existing products and states a clear brief.",
          "7-8": "Clearly describes the need with simple evidence, organizes basic primary/secondary research, compares products with takeaways, and writes a focused brief.",
        },
        B: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Lists a few vague wishes; presents one rough unlabeled sketch.",
          "3-4": "Outlines basic requirements; presents 2 simple labeled ideas and picks one with a brief reason.",
          "5-6": "Lists clear design specs; creates 2–3 labeled ideas, explains the choice, and draws a simple plan.",
          "7-8": "States clear measurable requirements, develops diverse neat sketches, justifies the choice clearly, and lists tools/materials accurately.",
        },
        C: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Lists a few broad steps; incomplete outcome with minimal evidence.",
          "3-4": "Outlines main steps and tools; builds a simple working outcome with teacher support.",
          "5-6": "Follows a clear step list safely to create a functional outcome and notes any changes.",
          "7-8": "Follows a well-sequenced plan efficiently, demonstrates strong safe tool skills for grade level, and explains changes made.",
        },
        D: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "States simple opinions with no real testing.",
          "3-4": "Outlines simple tests and states whether the product worked.",
          "5-6": "Uses simple tests to check key requirements, outlines realistic improvements, and states user impact.",
          "7-8": "Designs clear simple tests generating basic data, checks every requirement honestly, and explains practical improvements and user help.",
        },
      },
    },
    2: {
      label: "MYP Year 2 (Grade 7)",
      rigor: "Emerging",
      commandFocus: "Outline · Describe",
      summary: "Clear problem framing, basic primary/secondary research notes, simple measurable targets, and honest testing reflection.",
      bands: {
        A: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "States a general problem with no audience data or product comparison.",
          "3-4": "Outlines the need, mentions primary/secondary research, and describes 2 products superficially.",
          "5-6": "Describes the need with basic user evidence, prioritizes simple research, compares 2–3 products, and writes a clear brief.",
          "7-8": "Explains the need with solid context, prioritizes primary/secondary research cleanly, compares 3+ products with clear takeaways, and summarizes findings in a detailed brief.",
        },
        B: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Lists vague wishes and 1 rough concept without justification.",
          "3-4": "Outlines basic specs, sketches 2–3 ideas with limited labels, and picks one briefly.",
          "5-6": "Develops mostly measurable specs, annotates 3 distinct ideas, explains selection against key needs, and draws clear planning views.",
          "7-8": "Develops clear measurable specs, creates diverse annotated ideas, justifies selection objectively, and provides neat dimensioned planning drawings and resource lists.",
        },
        C: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Brief steps without timings; incomplete outcome.",
          "3-4": "Basic sequence mentioning tools/times; partially working outcome with limited log.",
          "5-6": "Follows a logical plan safely to build a working solution and explains changes made.",
          "7-8": "Constructs an efficient timed plan, shows competent safe skills with process photos, follows the plan closely, and justifies changes.",
        },
        D: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Informal opinions ('friends liked it') without measurable data.",
          "3-4": "Basic tests collecting limited info; outlines simple strengths/improvements.",
          "5-6": "Structured tests tied to specs; evaluates key targets honestly and describes realistic improvements and user impact.",
          "7-8": "Detailed tests generating useful data; evaluates all specs with evidence and clearly explains improvements and client impact.",
        },
      },
    },
    3: {
      label: "MYP Year 3 (Grade 8)",
      rigor: "Developing",
      commandFocus: "Describe · Explain",
      summary: "Organized research priorities, structured product comparisons, mostly measurable specs, planned-vs-actual tracking, and data-backed evaluation.",
      bands: {
        A: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "States the problem briefly; minimal research plan or product analysis.",
          "3-4": "Outlines need with limited proof; identifies some primary/secondary sources; describes pros/cons of existing products.",
          "5-6": "Explains the need with relevant evidence; prioritizes research; analyses 3+ products across consistent categories; develops a clear brief.",
          "7-8": "Explains and justifies the need with strong evidence; prioritizes research with rationale; thoroughly analyses 3–4 products with takeaways; synthesizes a detailed brief.",
        },
        B: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Vague requirements; rough sketches with personal-preference choice.",
          "3-4": "Basic specs (some unmeasurable); small range of ideas; simple selection reason and basic drawings.",
          "5-6": "Clear measurable specs; range of annotated feasible ideas; justifies choice against most specs; accurate planning drawings/materials.",
          "7-8": "Detailed measurable specs linked to research; diverse annotated ideas; matrix-backed justification with trade-offs; dimensioned working drawings + full resource list.",
        },
        C: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Broad phase list; weak skill documentation; incomplete outcome.",
          "3-4": "Basic timed plan; satisfactory skills; follows parts of plan with simple change notes.",
          "5-6": "Logical timed plan with safety checks; competent documented skills; working outcome tracking most steps; explains changes.",
          "7-8": "Optimized replicable plan; precise safe technical skills with process proof; tracks planned vs actual; justifies changes against specs.",
        },
        D: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Vague informal checks; unsupported praise; generic wishes.",
          "3-4": "Basic tests with limited data; checks a few specs; outlines basic improvements.",
          "5-6": "Relevant data-generating tests; evaluates most specs with real results; explains practical improvements and audience impact.",
          "7-8": "Repeatable fair tests generating rich data; critically evaluates every spec; explains prioritized improvements and balanced client impact.",
        },
      },
    },
    4: {
      label: "MYP Year 4 (Grade 9)",
      rigor: "Intermediate",
      commandFocus: "Explain · Analyse",
      summary: "Evidence-backed reasoning across Criteria A–D with quantified targets, technical settings, justified changes, and critical evaluation.",
      bands: {
        A: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Minimal problem statement; weak/unprioritized research; superficial product mention.",
          "3-4": "Outlines need and basic sources; describes products with pros/cons; brief lacks tight research link.",
          "5-6": "Explains need with clear evidence; prioritizes primary & secondary research; analyses range of products; writes detailed brief with constraints.",
          "7-8": "Explains and thoroughly justifies need with triangulated data; prioritized research with clear rationale; critically analyses 4+ products with metrics; synthesizes tight brief.",
        },
        B: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Unmeasurable wishes; rough unlabeled ideas; personal-preference choice.",
          "3-4": "Basic specs with missing targets; small range of ideas; limited justification and incomplete drawings.",
          "5-6": "Structured measurable specs; diverse clearly annotated ideas; objective matrix justification; dimensioned drawings and tool/material list.",
          "7-8": "Comprehensive research-linked measurable specs; diverse quantified concepts; weighted matrix with client input/trade-offs; scaled tolerance-annotated drawings + full BOM.",
        },
        C: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Generic steps; minimal technical precision; incomplete or non-functional outcome.",
          "3-4": "Basic sequence with partial tool/time notes; satisfactory skills; limited planned-vs-actual tracking.",
          "5-6": "Logical efficient plan with safety/QC checks; competent documented technical settings; functioning outcome; justified design/plan changes.",
          "7-8": "Peer-replicable optimized plan; precise safe mastery with clear process proof; planned-vs-actual verified; fully justifies changes with spec/cost/time impacts.",
        },
        D: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Informal opinion checks; broad praise; vague improvement wishes.",
          "3-4": "Basic test plan; evaluates a few specs with limited data; simple improvement notes.",
          "5-6": "Structured tests generating solid data; evaluates most specs honestly (Pass/Partial/Fail); explains targeted improvements and client impact.",
          "7-8": "Detailed fair multi-trial tests; critically evaluates every spec with root causes; prioritized evidence-linked redesigns; balanced multi-dimensional client impact.",
        },
      },
    },
    5: {
      label: "MYP Year 5 (Grade 10 / ePortfolio)",
      rigor: "ePortfolio Standard (40-page max)",
      commandFocus: "Explain & Justify · Critically Evaluate",
      summary: "Full IB ePortfolio rigor: max 40 assessed A4 pages (+10 optional appendix), triangulated client evidence, repeatable data-generating tests, and honest critical evaluation.",
      bands: {
        A: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "States or gives a limited outline of the need; minimal research or product analysis; vague brief.",
          "3-4": "Outlines the need with limited proof; identifies some primary/secondary sources; describes products with pros/cons; basic design brief.",
          "5-6": "Explains the need with supporting evidence; prioritizes primary & secondary research; analyses a range of products; develops clear brief summarizing findings.",
          "7-8": "Explains and thoroughly justifies the need using compelling client data; identifies & prioritizes comprehensive research; critically analyses 4–5+ products with metrics & takeaways; detailed synthesized brief.",
        },
        B: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Lists limited/unmeasurable specs; rough ideas; chooses design on personal preference; incomplete planning sketch.",
          "3-4": "Outlines basic specs (some unmeasurable); presents small range of ideas; limited justification; basic planning drawings/materials.",
          "5-6": "Develops structured measurable specs; diverse annotated feasible ideas; justifies choice against most specs; accurate dimensioned planning drawings & requirements.",
          "7-8": "Comprehensive measurable specs linked to research; diverse quantified ideas clearly interpretable by others; weighted decision matrix with stakeholder input & trade-offs; scaled accurate working drawings, tolerances & full BOM/PPE.",
        },
        C: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Minimal plan without times/tools; basic making notes; incomplete or non-functional solution; unjustified change mention.",
          "3-4": "Basic sequence with partial tool/time details; satisfactory skills; partially working solution; simple reasons for changes.",
          "5-6": "Logical efficient plan with safety & QC checks; competent documented technical skills; follows plan to create functioning outcome; explains most changes.",
          "7-8": "Highly detailed peer-replicable plan optimizing time/resources; excellent precision & safe mastery with dated visual proof; follows plan (planned vs actual) to create polished working solution; fully justifies all design/plan changes with spec impacts.",
        },
        D: {
          "0": "Does not reach a standard described by any descriptor.",
          "1-2": "Vague informal checks; broad unsupported success claims; generic wishes ('spend more time'); assumed user benefit.",
          "3-4": "Basic testing methods with limited data; evaluates a few specs; outlines simple improvements and general positive user effects.",
          "5-6": "Relevant data-generating tests; evaluates most specs transparently; explains practical improvements tied to findings; explains audience impact with observations.",
          "7-8": "Detailed fair repeatable multi-trial tests generating quantitative & qualitative data; critically evaluates every spec with root causes; prioritized evidence-linked redesigns with trade-offs/re-tests; explains positive & limiting impacts with client data.",
        },
      },
    },
  };

  // Transparent generic / over-polished prose phrases (signal only — NEVER an AI verdict!)
  const GENERIC_CLICHES = [
    "delve into", "testament to", "plays a crucial role", "plays a pivotal role",
    "in conclusion, it is important", "tapestry of", "seamless integration",
    "game-changer", "holistic approach", "foster a sense of", "multifaceted",
    "it is worth noting that", "furthermore, it is essential", "comprehensive framework",
  ];

  function analyzeAuthenticitySignals({ fullText, sections, strippedLinesCount = 0, visualNotes = "", pageCount = null }) {
    const raw = (fullText || "").trim();
    const words = raw ? raw.split(/\s+/).length : 0;
    const signals = [];
    let attentionCount = 0;

    // 1. Placeholders & leftover template text
    const placeholderHits = [];
    if (/_{3,}/.test(raw)) placeholderHits.push("blank fill-in fields (____)");
    if (/\b(?:student to complete|insert (?:photo|screenshot|image|your)|paste here|name\s*:\s*_+)/i.test(raw)) placeholderHits.push("unfinished template instructions");
    if (/\b(?:technical skills to describe|only if the student actually|describe how you will)\b/i.test(raw)) placeholderHits.push("leftover prompt guidance notes");
    if (/\b(?:tbd|lorem ipsum|\[insert)\b/i.test(raw)) placeholderHits.push("unreplaced placeholder text");
    if (placeholderHits.length) {
      attentionCount += 2;
      signals.push({ level: "warn", title: "Leftover Template / Placeholder Text", detail: `Detected: ${placeholderHits.join(", ")}. Confirm the student replaced all prompt scaffolds with their own work.` });
    } else {
      signals.push({ level: "ok", title: "Template Cleanliness", detail: "No blank placeholder lines or leftover template instructions detected." });
    }

    // 2. Future / conditional tense inside C & D
    const cdText = `${sections.C || ""}\n${sections.D || ""}`;
    const futureMatches = cdText.match(/\b(?:it should be confirmed after testing|will be tested|may make|may support|could help after|to be tested|going to build)\b/gi) || [];
    if (futureMatches.length) {
      attentionCount += 1;
      const sample = [...new Set(futureMatches.map((m) => m.toLowerCase()))].slice(0, 4).join('", "');
      signals.push({ level: "warn", title: "Future / Conditional Tense in C or D", detail: `Found ${futureMatches.length} phrase(s) like "${sample}". Criteria C and D should report completed past-tense actions and real test results.` });
    } else if (cdText.trim().length > 40) {
      signals.push({ level: "ok", title: "Action Tense in C & D", detail: "No obvious future/conditional planning phrasing detected in Creating/Evaluating." });
    }

    // 3. Specificity / Primary Data Density (anti-fluff check)
    const metricCount = (raw.match(/\b\d+(?:\.\d+)?\s*(?:%|mm|cm|m|g|kg|ml|min|minutes|sec|s|hours?|students?|users?|respondents?|trials?|\/\d+|\$|€|£)/gi) || []).length;
    const per500 = words >= 50 ? Math.round((metricCount / words) * 500) : metricCount;
    if (words >= 200 && per500 < 2) {
      attentionCount += 1;
      signals.push({ level: "warn", title: "Low Specificity / Primary Data Density", detail: `Only ${metricCount} concrete measurement(s)/data figure(s) across ${words} words (~${per500} per 500 words). High-level generic prose may indicate ungrounded writing or missing evidence.` });
    } else if (words >= 30) {
      signals.push({ level: "ok", title: "Specificity / Data Density", detail: `Found ${metricCount} concrete measurement(s)/data figure(s) across ${words} words (~${per500} per 500 words).` });
    }

    // 4. Generic / polished cliché phrasing signal (strictly neutral, EAL-safe!)
    const low = raw.toLowerCase();
    const clicheHits = GENERIC_CLICHES.filter((ph) => low.includes(ph));
    if (clicheHits.length >= 2) {
      attentionCount += 1;
      signals.push({ level: "info", title: "Generic Polished Phrasing Signal", detail: `Contains ${clicheHits.length} common template/AI-like phrase(s): "${clicheHits.slice(0, 4).join('", "')}". This alone does NOT prove AI use — compare with the student's usual classroom writing voice.` });
    } else {
      signals.push({ level: "ok", title: "Writing Voice Specificity", detail: "No cluster of common generic/AI cliché phrases detected." });
    }

    // 5. Stripped boilerplate headers + Page limit + Visual proof
    if (strippedLinesCount > 0) {
      signals.push({ level: "info", title: "Copied Rubric Prompts Excluded", detail: `Excluded ${strippedLinesCount} copied IB heading/instruction line(s) before scoring so prompt text cannot inflate grades.` });
    }
    if (pageCount !== null && pageCount > 40) {
      attentionCount += 2;
      signals.push({ level: "bad", title: "IB 40-Page Limit Exceeded", detail: `File has ${pageCount} pages. Moderators stop reading after page 40.` });
    }
    signals.push({ level: "info", title: "Visual Evidence Review Required", detail: visualNotes || "Text checks cannot inspect drawings, CAD views, stock-photo misuse, or manufacturing photos — confirm authentic student visuals manually." });

    // Tailored 60-second teacher check-in / viva questions
    const vivaQuestions = [
      sections.A && sections.A.length > 40
        ? "Criterion A check-in: Ask how they collected their primary research data (who they surveyed/interviewed and one surprising answer)."
        : "Criterion A check-in: Ask who their real client/user is and what exact problem evidence they observed firsthand.",
      sections.C && sections.C.length > 40
        ? "Criterion C check-in: Ask them to walk through one real mistake or modification during building and which exact measurement/tool setting changed."
        : "Criterion C check-in: Ask to see dated work-in-progress photos, file history, or code commits proving they created the solution.",
      sections.D && sections.D.length > 40
        ? "Criterion D check-in: Ask which specific test fell short of its B.i target and what exact change they would make first if rebuilding."
        : "Criterion D check-in: Ask for one real user quote or raw test number confirming the solution was actually tested.",
    ];

    const status = attentionCount >= 3 ? "Action Needed" : attentionCount >= 1 ? "Review Recommended" : "Clear";
    const statusClass = attentionCount >= 3 ? "alert-bad" : attentionCount >= 1 ? "" : "alert-ok";

    return {
      status,
      statusClass,
      attentionCount,
      disclaimer: "These are transparent process & evidence signals — NOT an automated 'X% AI-written' detector (which can produce false positives, especially for multilingual/EAL students). Always verify with process photos, version history, and a brief student conversation.",
      signals,
      vivaQuestions,
    };
  }

  window.IB_RUBRICS_DATA = {
    YEAR_RUBRICS,
    analyzeAuthenticitySignals,
  };
})();
