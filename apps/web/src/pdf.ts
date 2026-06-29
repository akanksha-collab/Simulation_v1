import { jsPDF } from "jspdf";
import type { GenerateRequest, GenerateResponse, ResearchSummary } from "./types";
import { summarizeSteps, fmtUsd, fmtSecs } from "./steps";
import { loadRobotoFonts, type RobotoFonts } from "./fonts";

// Embedded font family used for all text. Roboto ships inside the PDF, so the
// report looks the same on every viewer/OS regardless of installed fonts.
const FONT = "Roboto";

// Page geometry (US Letter, points).
const MARGIN = 48;
const LINE = 14; // default line height
const HEADING_GAP = 6;

/**
 * Defensive text normalization before layout. The PDF embeds Roboto so it
 * renders consistently on any system, but we still fold the common "smart"
 * punctuation LLMs emit (curly quotes, em/en dashes, ellipsis, fancy bullets)
 * to plain ASCII, collapse non-breaking/figure spaces, and strip zero-width
 * characters. This keeps word wrapping reliable and guarantees no glyph is ever
 * missing, whatever the model returns.
 */
function san(text: string): string {
  if (!text) return text;
  return text
    .replace(/[‘’‚‛′]/g, "'") // single quotes / prime
    .replace(/[“”„‟″]/g, '"') // double quotes / prime
    .replace(/[–—―]/g, "-") // en/em/horizontal-bar dashes
    .replace(/…/g, "...") // ellipsis
    .replace(/[•‣◦⁃∙]/g, "*") // bullets
    .replace(/[   ]/g, " ") // non-breaking / figure spaces
    .replace(/[​-‍﻿]/g, "") // zero-width chars
    // Drop any remaining char outside the basic Latin-1 range jsPDF can render.
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "");
}

const RESEARCH_SECTIONS: { key: keyof ResearchSummary; label: string }[] = [
  { key: "similarCases", label: "Similar cases" },
  { key: "audienceSegments", label: "Audience segments" },
  { key: "publicMotivations", label: "Public motivations" },
  { key: "publicConcerns", label: "Public concerns" },
  { key: "platformInsights", label: "Platform insights" },
  { key: "trendContext", label: "Trend & cultural context" },
  { key: "trustFactors", label: "Trust & credibility factors" },
];

/**
 * Thin layout helper around jsPDF: a running y-cursor with automatic page
 * breaks. Content is laid out as real (selectable) text, so long runs paginate
 * cleanly rather than being rasterized.
 */
class Doc {
  private doc: jsPDF;
  private y: number;
  private readonly pageW: number;
  private readonly pageH: number;
  private readonly contentW: number;

  constructor(fonts: RobotoFonts) {
    this.doc = new jsPDF({ unit: "pt", format: "letter" });
    // Embed Roboto (regular + bold) so the report renders identically on any
    // viewer/OS without relying on locally installed fonts.
    this.doc.addFileToVFS("Roboto-Regular.ttf", fonts.regular);
    this.doc.addFont("Roboto-Regular.ttf", FONT, "normal");
    this.doc.addFileToVFS("Roboto-Bold.ttf", fonts.bold);
    this.doc.addFont("Roboto-Bold.ttf", FONT, "bold");
    this.doc.setFont(FONT, "normal");
    this.pageW = this.doc.internal.pageSize.getWidth();
    this.pageH = this.doc.internal.pageSize.getHeight();
    this.contentW = this.pageW - MARGIN * 2;
    this.y = MARGIN;
  }

  private ensure(space: number) {
    if (this.y + space > this.pageH - MARGIN) {
      this.doc.addPage();
      this.y = MARGIN;
    }
  }

  /** Vertical gap. */
  gap(h = LINE) {
    this.y += h;
  }

  title(text: string) {
    this.ensure(30);
    this.doc.setFont(FONT, "bold");
    this.doc.setFontSize(20);
    this.doc.text(san(text), MARGIN, this.y);
    this.y += 26;
    this.doc.setFontSize(11);
    this.doc.setFont(FONT, "normal");
  }

  /** level 1 = section header, 2 = subsection. */
  heading(text: string, level: 1 | 2 = 1) {
    const size = level === 1 ? 15 : 12;
    this.gap(level === 1 ? LINE : HEADING_GAP);
    this.ensure(size + 8);
    this.doc.setFont(FONT, "bold");
    this.doc.setFontSize(size);
    const lines = this.doc.splitTextToSize(san(text), this.contentW) as string[];
    for (const ln of lines) {
      this.ensure(size + 4);
      this.doc.text(ln, MARGIN, this.y);
      this.y += size + 4;
    }
    this.doc.setFontSize(11);
    this.doc.setFont(FONT, "normal");
    this.y += HEADING_GAP;
  }

  paragraph(text: string, opts: { bold?: boolean; indent?: number } = {}) {
    if (!text) return;
    const indent = opts.indent ?? 0;
    this.doc.setFont(FONT, opts.bold ? "bold" : "normal");
    this.doc.setFontSize(11);
    const lines = this.doc.splitTextToSize(san(text), this.contentW - indent) as string[];
    for (const ln of lines) {
      this.ensure(LINE);
      this.doc.text(ln, MARGIN + indent, this.y);
      this.y += LINE;
    }
    this.doc.setFont(FONT, "normal");
  }

  /** "Label: value" with the label in bold. */
  keyVal(label: string, value: string) {
    if (!value) return;
    this.paragraph(`${label}: ${value}`);
  }

  bullets(items: string[]) {
    this.doc.setFontSize(11);
    for (const item of items) {
      if (!item) continue;
      const lines = this.doc.splitTextToSize(san(item), this.contentW - 14) as string[];
      lines.forEach((ln, i) => {
        this.ensure(LINE);
        this.doc.text(i === 0 ? "•" : " ", MARGIN, this.y);
        this.doc.text(ln, MARGIN + 14, this.y);
        this.y += LINE;
      });
    }
  }

  muted(text: string) {
    this.doc.setTextColor(130);
    this.paragraph(text);
    this.doc.setTextColor(0);
  }

  save(name: string) {
    this.doc.save(name);
  }
}

export async function downloadReportPdf(
  data: GenerateResponse,
  request?: GenerateRequest | null
) {
  const { result, simulation, simulationError, report, reportError } = data;
  const fonts = await loadRobotoFonts();
  const d = new Doc(fonts);

  // 1. Title block ----------------------------------------------------------
  d.title("Audience Persona Research Report");
  d.muted(`Generated ${new Date().toLocaleString()}`);
  d.keyVal("Models", modelList(data));

  // 2. Inputs (what the user provided) --------------------------------------
  if (request) {
    d.heading("Inputs");
    inputBlock(d, "Content", request.content);
    attachmentBlock(d, data, "content", "Content — attached files");
    inputBlock(d, "User goal", request.userGoal);
    inputBlock(d, "Audience questions", request.audienceQuestions);
    inputBlock(d, "Historical data", request.historicalData);
    attachmentBlock(d, data, "historicalData", "Historical data — attached files");
    inputBlock(d, "Additional instructions", request.additionalInstructions);
  }

  // 3. Cost & time summary --------------------------------------------------
  const summary = summarizeSteps(data);
  d.heading("Cost & time by step");
  for (const s of summary.steps) {
    if (s.present) {
      d.paragraph(`${s.label}  —  ${fmtUsd(s.costUsd)}  ·  ${fmtSecs(s.elapsedMs)}`);
    } else {
      d.muted(`${s.label}  —  did not run`);
    }
  }
  d.paragraph(
    `Total  —  ${fmtUsd(summary.totalCostUsd)}  ·  ${fmtSecs(summary.totalElapsedMs)}`,
    { bold: true }
  );

  // 4. Report ---------------------------------------------------------------
  d.heading("Report");
  if (reportError) {
    d.muted(`Report did not run: ${reportError}`);
  } else if (!report) {
    d.muted("No report available.");
  } else {
    const r = report.result;
    d.paragraph(`Goal achievement: ${r.goalAchievementScore}/100`, { bold: true });
    if (r.headline) d.paragraph(r.headline);
    if (r.scoreRationale) d.paragraph(r.scoreRationale);
    const sb = r.sentimentBreakdown;
    d.keyVal(
      "Sentiment",
      `Positive ${sb.positivePct}% · Mixed ${sb.mixedPct}% · Neutral ${sb.neutralPct}% · Negative ${sb.negativePct}%`
    );
    if (r.strengths.length) {
      d.heading("What you can achieve", 2);
      for (const s of r.strengths) {
        d.paragraph(`${s.title} (${s.supportPct}% of audience)`, { bold: true });
        d.paragraph(s.detail, { indent: 14 });
      }
    }
    if (r.improvements.length) {
      d.heading("What to improve", 2);
      for (const imp of r.improvements) {
        d.paragraph(`${imp.title} [${imp.priority} priority]`, { bold: true });
        d.paragraph(imp.detail, { indent: 14 });
        if (imp.expectedImpact)
          d.paragraph(`Expected impact: ${imp.expectedImpact}`, { indent: 14 });
      }
    }
    if (r.keyFindings.length) {
      d.heading("Key findings", 2);
      d.bullets(r.keyFindings);
    }
  }

  // 5. Research -------------------------------------------------------------
  d.heading("Research");
  const conf = result.confidence;
  d.keyVal("Confidence", `${conf.level}${conf.why ? ` — ${conf.why}` : ""}`);
  for (const { key, label } of RESEARCH_SECTIONS) {
    const items = result.researchSummary[key] ?? [];
    d.heading(label, 2);
    if (items.length === 0) d.muted("No findings.");
    else d.bullets(items);
  }

  // 6. Archetypes -----------------------------------------------------------
  d.heading(`Archetypes (${result.personaArchetypes.length})`);
  for (const a of result.personaArchetypes) {
    d.paragraph(a.name, { bold: true });
    d.keyVal("Audience role", a.audienceRole);
    d.keyVal("Why relevant", a.whyRelevant);
    d.gap(HEADING_GAP);
  }

  // 7. Personas -------------------------------------------------------------
  d.heading(`Personas (${result.personas.length})`);
  for (const p of result.personas) {
    d.heading(`${p.name}${p.archetype ? ` — ${p.archetype}` : ""}`, 2);
    const id = p.identity;
    const age = id.ageRange?.length ? id.ageRange.join("–") : "";
    d.keyVal(
      "Identity",
      [age && `age ${age}`, id.role, id.lifeStage, id.location].filter(Boolean).join(" · ")
    );
    if (p.bio) d.paragraph(p.bio);
    listLine(d, "Traits", p.mindset.traits);
    listLine(d, "Beliefs", p.mindset.beliefs);
    listLine(d, "Values", p.mindset.values);
    listLine(d, "Goals", p.mindset.goals);
    listLine(d, "Channels", p.behavior.channels);
    listLine(d, "Habits", p.behavior.habits);
    d.keyVal("Knowledge level", p.behavior.knowledgeLevel);
    listLine(d, "Needs", p.needs);
    listLine(d, "Pain points", p.painPoints);
  }

  // 8. Questions ------------------------------------------------------------
  d.heading("Questions asked to personas");
  const q = result.questionsToAskPersonas;
  questionGroup(d, "Based on user goal", q.basedOnUserGoal);
  questionGroup(d, "Cross questions", q.crossQuestions);
  questionGroup(d, "Improvement questions", q.improvementQuestions);

  // 9. Simulation -----------------------------------------------------------
  d.heading("Simulation");
  if (simulationError) {
    d.muted(`Simulation did not run: ${simulationError}`);
  } else if (!simulation || simulation.result.responses.length === 0) {
    d.muted("No simulation results available.");
  } else {
    const m = simulation.meta;
    d.paragraph(`${m.succeeded} of ${m.personaCount} personas reacted`);
    for (const resp of simulation.result.responses) {
      d.heading(`${resp.personaName || resp.personaId || "Persona"} — ${resp.sentiment}`, 2);
      if (resp.error) {
        d.muted(`Failed: ${resp.error}`);
        continue;
      }
      if (resp.overallReaction) d.paragraph(resp.overallReaction);
      resp.answers.forEach((a, i) => {
        d.paragraph(`Q${i + 1}. ${a.question}`, { bold: true });
        d.paragraph(a.answer, { indent: 14 });
      });
    }
  }

  d.save("persona-research-report.pdf");
}

/** Render a labeled input value as a subsection, preserving the user's line breaks. */
function inputBlock(d: Doc, label: string, value?: string) {
  const text = (value ?? "").trim();
  if (!text) return;
  d.heading(label, 2);
  for (const line of text.split(/\r?\n/)) {
    if (line.trim()) d.paragraph(line);
    else d.gap(7);
  }
}

// The PDF can't embed playable media, so list each attached file's name and the
// text the model read out of it — otherwise a file-only input prints blank.
function attachmentBlock(
  d: Doc,
  data: GenerateResponse,
  field: "content" | "historicalData",
  label: string
) {
  const files = (data.extraction?.attachments ?? []).filter((a) => a.field === field);
  if (files.length === 0) return;
  d.heading(label, 2);
  for (const f of files) {
    d.paragraph(`${f.name} (${f.type || "file"})`, { bold: true });
    const text = f.text.trim();
    if (text) {
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) d.paragraph(line);
        else d.gap(7);
      }
    }
  }
}

/** Render a "Label: a, b, c" line for a string list (skips empties). */
function listLine(d: Doc, label: string, items: string[]) {
  const vals = (items ?? []).filter(Boolean);
  if (vals.length) d.keyVal(label, vals.join(", "));
}

function questionGroup(d: Doc, label: string, items: string[]) {
  const vals = (items ?? []).filter(Boolean);
  if (!vals.length) return;
  d.heading(label, 2);
  d.bullets(vals);
}

/** Distinct model names across the stages that ran. */
function modelList(data: GenerateResponse): string {
  const models = [
    // "local" means documents were parsed in code (no model) — skip it.
    data.extraction?.meta.model === "local" ? undefined : data.extraction?.meta.model,
    data.meta.model,
    data.simulation?.meta.model,
    data.report?.meta.model,
  ].filter((m): m is string => Boolean(m));
  return Array.from(new Set(models)).join(", ");
}
