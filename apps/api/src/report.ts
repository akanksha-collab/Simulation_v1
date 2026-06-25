import { startObservation } from "@langfuse/tracing";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { getReportPrompt } from "./langfuse.js";
import { runReport, type Usage } from "./anthropic.js";
import {
  reportModelOutputSchema,
  reportJsonSchema,
  type ReportResult,
  type ResearchSummary,
  type SentimentBreakdown,
  type SimulationResponse,
} from "./schemas.js";

// Sonnet 4.6 pricing (USD per token). No web search in this step.
const PRICE_INPUT_PER_TOKEN = 3 / 1_000_000;
const PRICE_OUTPUT_PER_TOKEN = 15 / 1_000_000;

export interface ReportInput {
  content: string;
  userGoal: string;
  audienceQuestions: string;
  historicalData?: string;
  researchSummary?: ResearchSummary;
  responses: SimulationResponse[];
}

export interface ReportMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: Usage;
  costUsd: number;
  elapsedMs: number;
  /** Number of non-errored reactions the report was based on. */
  basis: number;
}

function makeLogger(startedAt: number, onLog?: (line: string) => void) {
  return (msg: string) => {
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
    const line = `[report +${secs}s] ${msg}`;
    logger.info(line);
    onLog?.(line);
  };
}

/** Bucket a free-text sentiment into one of four buckets. Mirrors the spirit of
    the frontend `sentimentClass`, with an explicit neutral bucket. */
type SentimentBucket = "positive" | "neutral" | "negative" | "mixed";
function normalizeSentiment(sentiment: string): SentimentBucket {
  const s = sentiment.toLowerCase();
  if (/(positive|enthusiastic|supportive|excited|favou?rable)/.test(s)) return "positive";
  if (/(negative|skeptical|sceptical|concerned|opposed|hostile|frustrated)/.test(s))
    return "negative";
  if (/neutral|indifferent|ambivalent/.test(s)) return "neutral";
  return "mixed";
}

/** Deterministic sentiment distribution over the successful reactions. */
function computeSentimentBreakdown(
  responses: SimulationResponse[]
): SentimentBreakdown {
  const counts = { positive: 0, neutral: 0, negative: 0, mixed: 0 };
  let total = 0;
  for (const r of responses) {
    if (r.error) continue;
    counts[normalizeSentiment(r.sentiment)]++;
    total++;
  }
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return {
    ...counts,
    positivePct: pct(counts.positive),
    neutralPct: pct(counts.neutral),
    negativePct: pct(counts.negative),
    mixedPct: pct(counts.mixed),
  };
}

/** Render the research summary compactly for the prompt (optional context). */
function renderResearchSummary(rs?: ResearchSummary): string {
  if (!rs) return "";
  const section = (label: string, items: string[]) =>
    items.length ? `${label}: ${items.join("; ")}` : "";
  return [
    section("Audience segments", rs.audienceSegments),
    section("Public concerns", rs.publicConcerns),
    section("Public motivations", rs.publicMotivations),
    section("Trust factors", rs.trustFactors),
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** Compact dump of one reaction for the prompt. */
function renderReaction(r: SimulationResponse, i: number): string {
  if (r.error) {
    return `### ${i + 1}. ${r.personaName || r.personaId} — (no reaction: ${r.error})`;
  }
  const qa = r.answers
    .map((a) => `- Q: ${a.question}\n  A: ${a.answer}`)
    .join("\n");
  return [
    `### ${i + 1}. ${r.personaName || r.personaId} [sentiment: ${r.sentiment}]`,
    `Overall: ${r.overallReaction}`,
    qa,
  ]
    .filter((l) => l.trim() !== "")
    .join("\n");
}

function buildUserText(
  input: ReportInput,
  breakdown: SentimentBreakdown,
  basis: number
): string {
  const research = renderResearchSummary(input.researchSummary);
  const reactions = input.responses.map(renderReaction).join("\n\n");

  return [
    "# CONTENT THAT WAS TESTED",
    input.content,
    "",
    "# CREATOR'S GOAL",
    input.userGoal,
    "",
    "# WHAT THE CREATOR WANTED TO LEARN FROM THE AUDIENCE",
    input.audienceQuestions,
    "",
    input.historicalData ? `# HISTORICAL CONTEXT\n${input.historicalData}\n` : "",
    research ? `# AUDIENCE RESEARCH SUMMARY\n${research}\n` : "",
    "# AGGREGATE SENTIMENT BREAKDOWN (computed from the reactions; treat as ground truth)",
    `Based on ${basis} reactions — ` +
      `positive: ${breakdown.positive} (${breakdown.positivePct}%), ` +
      `neutral: ${breakdown.neutral} (${breakdown.neutralPct}%), ` +
      `negative: ${breakdown.negative} (${breakdown.negativePct}%), ` +
      `mixed: ${breakdown.mixed} (${breakdown.mixedPct}%)`,
    "",
    `# THE ${basis} AUDIENCE REACTIONS`,
    reactions,
    "",
    "---",
    "Analyze the reactions above and submit your report with the submit_report tool.",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** Validate the tool output: score in range and priorities recognized. */
function validateReport(json: unknown): string | null {
  const parsed = reportModelOutputSchema.safeParse(json);
  if (!parsed.success) {
    return parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
  }
  const r = parsed.data;
  if (r.goalAchievementScore < 0 || r.goalAchievementScore > 100) {
    return `goalAchievementScore must be between 0 and 100 (got ${r.goalAchievementScore})`;
  }
  const allowed = new Set(["high", "medium", "low"]);
  for (const imp of r.improvements) {
    if (!allowed.has(imp.priority.toLowerCase())) {
      return `improvement priority must be one of high/medium/low (got "${imp.priority}")`;
    }
  }
  return null;
}

export async function generateReport(
  input: ReportInput,
  signal?: AbortSignal,
  onLog?: (line: string) => void
): Promise<{ result: ReportResult; meta: ReportMeta }> {
  const startedAt = Date.now();
  const log = makeLogger(startedAt, onLog);
  const tracing = config.langfuse.enabled;

  const breakdown = computeSentimentBreakdown(input.responses);
  const basis = input.responses.filter((r) => !r.error).length;

  log(`start: model=${config.model} basis=${basis} tracing=${tracing}`);

  const prompt = await getReportPrompt();
  log(`report prompt loaded from ${prompt.source}`);

  const userText = buildUserText(input, breakdown, basis);

  const root = tracing
    ? startObservation("report-generation", {
        input: { userGoal: input.userGoal, basis },
      })
    : undefined;

  const gen = root?.startObservation(
    "report",
    { model: config.model, input: { basis } },
    { asType: "generation" }
  );

  try {
    const { json, usage } = await runReport(
      prompt.text,
      userText,
      reportJsonSchema,
      validateReport,
      signal
    );

    const modelOutput = reportModelOutputSchema.parse(json);
    const result: ReportResult = {
      ...modelOutput,
      // normalize priorities to lowercase for the UI
      improvements: modelOutput.improvements.map((i) => ({
        ...i,
        priority: i.priority.toLowerCase(),
      })),
      sentimentBreakdown: breakdown,
    };

    const costUsd =
      usage.input * PRICE_INPUT_PER_TOKEN + usage.output * PRICE_OUTPUT_PER_TOKEN;

    const meta: ReportMeta = {
      promptSource: prompt.source,
      model: config.model,
      usage,
      costUsd: Number(costUsd.toFixed(6)),
      elapsedMs: Date.now() - startedAt,
      basis,
    };

    gen
      ?.update({
        output: { goalAchievementScore: result.goalAchievementScore },
        usageDetails: { input: usage.input, output: usage.output },
      })
      .end();
    root?.update({ output: { meta } }).end();

    log(
      `complete: score=${result.goalAchievementScore} in ` +
        `${(meta.elapsedMs / 1000).toFixed(1)}s, $${meta.costUsd}`
    );

    return { result, meta };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    gen?.update({ output: { error: message } }).end();
    root?.update({ output: { error: message } }).end();
    throw err;
  }
}
