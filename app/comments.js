/* DEA App by CcMaurice — Comment Format Library, Pronouns, IB 1–7 Grade Bank & Placeholder Detector
 * Original, customizable teacher templates (zero student names stored).
 */
(() => {
  "use strict";

  const PRONOUNS = {
    they: { subj: "they", Subj: "They", obj: "them", poss: "their", Poss: "Their", verbBe: "are", verbHas: "have", verbS: "", refl: "themselves" },
    she:  { subj: "she",  Subj: "She",  obj: "her",  poss: "her",   Poss: "Her",   verbBe: "is",  verbHas: "has",  verbS: "s", refl: "herself" },
    he:   { subj: "he",   Subj: "He",   obj: "him",  poss: "his",   Poss: "His",   verbBe: "is",  verbHas: "has",  verbS: "s", refl: "himself" },
  };

  // Standard MYP /32 -> 1–7 grade boundary conversion
  function totalToIBGrade(total32) {
    const t = Math.max(0, Math.min(32, Number(total32) || 0));
    if (t <= 5) return 1;
    if (t <= 9) return 2;
    if (t <= 14) return 3;
    if (t <= 18) return 4;
    if (t <= 23) return 5;
    if (t <= 27) return 6;
    return 7;
  }

  const GRADE_LABELS = {
    1: "Beginning",
    2: "Emerging",
    3: "Developing",
    4: "Satisfactory",
    5: "Good",
    6: "Very Good",
    7: "Excellent",
  };

  // General IB Design Term Report Comments (Levels 1–7, pronoun-aware, polished from teacher samples)
  function buildGeneralReportComment(grade17, studentName = "The student", pronounKey = "they", shortVariant = false) {
    const p = PRONOUNS[pronounKey] || PRONOUNS.they;
    const name = (studentName || "").trim() || "The student";
    const possName = name === "The student" ? "The student's" : (name.endsWith("s") ? `${name}'` : `${name}'s`);

    if (shortVariant) {
      const shorts = {
        1: `${name} is beginning to explore design and needs close step-by-step guidance across investigation, planning, making, and testing.`,
        2: `${name} is developing early design skills and benefits from structured support to research clearly, build reliably, and test work.`,
        3: `${name} shows developing understanding of the design cycle, completing key stages with guidance; adding measurable detail and testing will strengthen ${p.poss} outcomes.`,
        4: `${name} demonstrates a satisfactory grasp of design, producing functional work with some guidance; greater independence and critical evaluation will raise ${p.poss} level.`,
        5: `${name} shows a good understanding of the design cycle, working with growing independence to create and test functional solutions; deeper justification and evaluation are the next steps.`,
        6: `${name} demonstrates a very good understanding of design, working independently to research, plan, build, and evaluate effective solutions linked to success criteria.`,
        7: `${name} shows an excellent understanding of the design cycle, independently creating polished, well-evidenced solutions supported by critical, balanced evaluation.`,
      };
      return shorts[grade17] || shorts[3];
    }

    const bank = {
      1: `${name} ${p.verbBe} beginning to explore design. ${p.Subj} need${p.verbS} considerable guidance to investigate a problem, plan a solution, and use tools safely. With support, ${p.subj} can follow simple steps to produce a basic outcome. ${p.Subj} ${p.verbBe} starting to understand why testing and feedback matter. Regular practice and step-by-step scaffolding will build ${p.poss} confidence.`,
      2: `${name} ${p.verbBe} developing early design skills. ${p.Subj} need${p.verbS} extra support to research problems, identify user needs, and plan simple solutions. ${p.Subj} can create basic products when given clear steps and guidance. Testing and improving ${p.poss} work remain challenging. Focused practice and consistent feedback will strengthen ${p.poss} foundations.`,
      3: `${name} ${p.verbBe} developing ${p.poss} understanding of the design cycle. With guidance, ${p.subj} can investigate a problem, propose simple ideas, and follow a plan to create a solution. ${possName} work is partly functional but needs more detail, evidence, and refinement. ${p.Subj} need${p.verbS} support testing ${p.poss} outcome and suggesting justified improvements. More consistent effort across all four design stages will build ${p.poss} skills.`,
      4: `${name} show${p.verbS} a satisfactory understanding of design. With some guidance, ${p.subj} identif${p.verbS ? "ies" : "y"} design problems, recognise${p.verbS} user needs, and prepare${p.verbS} basic plans. ${p.Subj} create${p.verbS} simple solutions using familiar tools and techniques. ${p.Subj} ${p.verbBe} developing ${p.poss} ability to test against success criteria and spot areas for improvement. Greater detail, independence, and reflection will strengthen ${p.poss} work.`,
      5: `${name} show${p.verbS} a good understanding of the design cycle. ${p.Subj} investigate${p.verbS} user needs, generate${p.verbS} suitable ideas, and create${p.verbS} functional solutions. ${p.Subj} follow${p.verbS} plans with growing independence and test${p.verbS} ${p.poss} work against success criteria. ${p.Subj} can explain strengths and suggest relevant improvements. To move further, ${p.subj} should justify design choices more clearly, add planning precision, and evaluate more critically.`,
      6: `${name} show${p.verbS} a very good understanding of design. ${p.Subj} work${p.verbS} independently through the design cycle, investigating needs and developing well-considered ideas. ${p.Poss} plans are organised, and ${p.subj} create${p.verbS} effective solutions using appropriate tools and techniques. ${p.Subj} test${p.verbS} ${p.poss} work carefully and propose${p.verbS} sensible improvements. ${p.Poss} evaluations are thoughtful and clearly linked to success criteria.`,
      7: `${name} show${p.verbS} an excellent understanding of the design cycle. ${p.Subj} investigate${p.verbS} users and contexts thoroughly, then develop${p.verbS} original ideas supported by detailed plans. ${p.Subj} create${p.verbS} polished solutions with strong technical skill and work${p.verbS} independently to test and refine them. ${p.Poss} evaluations are critical, balanced, and forward-looking. ${p.Subj} appl${p.verbS ? "ies" : "y"} all four design stages with creativity, confidence, and strong problem-solving.`,
    };
    return bank[grade17] || bank[3];
  }

  // Detect real-world placeholder / leftover-template / tense mistakes inspired by teacher moderation tables
  const QUALITY_CHECKS = {
    placeholder: [
      { re: /_{3,}/, label: "blank placeholder fields (____)" },
      { re: /\b(?:student to complete|insert (?:photo|screenshot|image|your)|paste here|name\s*:\s*_+)/i, label: "unfinished template instructions left in document" },
      { re: /\b(?:technical skills to describe|only if the student actually|describe how you will)/i, label: "leftover template prompt text" },
      { re: /\b(?:tbd|lorem ipsum|placeholder|\[insert)/i, label: "unreplaced placeholder text" },
    ],
    futureTenseCD: [
      { re: /\b(?:it should be confirmed after testing|will be tested|may make|may support|could help after|to be tested)\b/i, label: "conditional/future-tense wording instead of past-tense evidence" },
    ],
    bibliography: [
      { re: /\b(?:bibliography|references|works cited)\b/i, label: "bibliography present" },
    ],
  };

  function detectQualityIssues(cid, rawText) {
    const text = rawText || "";
    const issues = [];
    for (const chk of QUALITY_CHECKS.placeholder) {
      if (chk.re.test(text)) issues.push(chk.label);
    }
    if (cid === "C" || cid === "D") {
      for (const chk of QUALITY_CHECKS.futureTenseCD) {
        if (chk.re.test(text)) issues.push(chk.label);
      }
    }
    return [...new Set(issues)];
  }

  // Build crisp one-sentence ManageBac explanation matching the teacher's exact sample style
  function buildManageBacSentence({ studentName = "The student", pronounKey = "they", cid, overallLevel, strongList = [], gapList = [] }) {
    const p = PRONOUNS[pronounKey] || PRONOUNS.they;
    const name = (studentName || "").trim();
    const possSubject = name ? (name.endsWith("s") ? `${name}'` : `${name}'s`) : "The student's";
    const strengthPhrase = strongList.length
      ? `${p.subj} show${p.verbS} solid work in ${strongList.slice(0, 2).join(" and ")}`
      : `${p.subj} make${p.verbS} an initial attempt across the criterion`;
    const gapPhrase = gapList.length
      ? gapList.slice(0, 3).join("; ")
      : "limited supporting evidence and verification across strands";

    return `${possSubject} overall Criterion ${cid} level is ${overallLevel} because, although ${strengthPhrase}, ${gapPhrase} — keeping the overall level at Level ${overallLevel}.`;
  }

  // Format any criterion object into the teacher's chosen comment style
  function formatCriterionByStyle(style, critObj, studentName, pronounKey) {
    const lvl = critObj.override_level ?? critObj.suggested_level;
    const band = lvl === 0 ? "0" : lvl <= 2 ? "1-2" : lvl <= 4 ? "3-4" : lvl <= 6 ? "5-6" : "7-8";
    const strongLabels = (critObj.strand_rows || [])
      .filter((r) => r.level >= 4)
      .map((r) => r.strand);
    const gapLabels = (critObj.quality_issues || []).length
      ? [...critObj.quality_issues, ...(critObj.missing_evidence || []).slice(0, 1)]
      : (critObj.missing_evidence || []).slice(0, 2);

    const managebacLine = buildManageBacSentence({
      studentName,
      pronounKey,
      cid: critObj.criterion,
      overallLevel: lvl,
      strongList: strongLabels,
      gapList: gapLabels.map((g) => g.replace(/\.$/, "")),
    });

    if (style === "managebac") return managebacLine;
    if (style === "short") {
      const nextStep = (critObj.improvements || ["add concrete evidence across strands i–iv"])[0];
      return `Criterion ${critObj.criterion}: ${lvl}/8 (Band ${band}). ${strongLabels.length ? "Strongest strands: " + strongLabels.join(", ") + ". " : ""}${nextStep}`;
    }
    if (style === "table") return managebacLine; // Table itself is rendered visually + ManageBac line beneath!
    if (style === "report17") return managebacLine; // Report card shows full 1–7 narrative at the top!
    if (style === "moderation") {
      return `Best-fit Criterion ${critObj.criterion} level: ${lvl}/8 (Band ${band}). Evidenced strengths: ${(critObj.strengths || []).join(" ") || "limited"}. Key blockers: ${gapLabels.join("; ") || "visual check required"}.`;
    }
    // detailed 4-line
    return [
      `Suggested Level: ${lvl}/8 (Band ${band})`,
      `Evidence: ${(critObj.evidence_found || ["Review section excerpts and attached visuals."])[0]}`,
      `Gap: ${gapLabels.join("; ") || "Add deeper justification and verify visuals before awarding 7–8."}`,
      `Next Step: ${(critObj.improvements || ["Add measurable evidence linked to strands i–iv."])[0]}`,
    ].join("\n");
  }

  window.IB_COMMENTS = {
    PRONOUNS,
    GRADE_LABELS,
    totalToIBGrade,
    buildGeneralReportComment,
    buildManageBacSentence,
    detectQualityIssues,
    formatCriterionByStyle,
  };
})();
