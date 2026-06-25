import { startObservation } from "@langfuse/tracing";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { getSystemPrompt } from "./langfuse.js";
import {
  runResearch,
  runPersonaBatch,
  type Usage,
} from "./anthropic.js";
import {
  foundationSchema,
  foundationJsonSchema,
  personaBatchSchema,
  personaBatchJsonSchema,
  personaSchema,
  type GenerateRequest,
  type Persona,
  type PersonaResult,
} from "./schemas.js";

// Sonnet 4.6 pricing + Anthropic web search
const PRICE_INPUT_PER_TOKEN = 3 / 1_000_000;
const PRICE_OUTPUT_PER_TOKEN = 15 / 1_000_000;
const PRICE_PER_SEARCH = 10 / 1_000;

export interface GenerateMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: Usage;
  searches: number;
  costUsd: number;
  elapsedMs: number;
  personaCount: number;
  batches: number;
}

/**
 * Timestamped progress logger, relative to the start of a generation run. Lines
 * go to the terminal and, if an `onLog` sink is supplied, to the browser too
 * (the SSE stream) so progress is visible live in the UI.
 */
function makeLogger(startedAt: number, onLog?: (line: string) => void) {
  return (msg: string) => {
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
    const line = `[generate +${secs}s] ${msg}`;
    logger.info(line);
    onLog?.(line);
  };
}

/**
 * Run a long async op while logging a heartbeat every `intervalMs`, so a silent
 * gap (e.g. a slow web-search turn) is visibly "still working" rather than hung.
 */
async function withHeartbeat<T>(
  log: (msg: string) => void,
  label: string,
  intervalMs: number,
  op: () => Promise<T>
): Promise<T> {
  const since = Date.now();
  const timer = setInterval(() => {
    log(`…still waiting on ${label} (${((Date.now() - since) / 1000).toFixed(0)}s elapsed)`);
  }, intervalMs);
  try {
    return await op();
  } finally {
    clearInterval(timer);
  }
}

function fillTemplate(req: GenerateRequest): string {
  const hist = req.historicalData?.trim() || "(none provided)";
  const extra = req.additionalInstructions?.trim() || "(none provided)";
  return [
    "# Content / Product / Ad / Announcement",
    req.content,
    "",
    "# What I Am Trying To Do",
    req.userGoal,
    "",
    "# What do you want to learn from the audience",
    req.audienceQuestions,
    "",
    "# Historical Data (optional)",
    hist,
    "",
    "# Additional Instructions (optional)",
    extra,
  ].join("\n");
}

function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output };
}

/** Turn a Zod safeParse failure into a compact, model-readable error string. */
function zodIssues(err: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return err.issues
    .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

/**
 * Validator for the research foundation tool call (used to retry on bad output).
 *
 * Goes beyond shape-checking: a strict tool schema happily accepts a degenerate
 * foundation (e.g. one archetype literally named "placeholder", empty question
 * lists), which then silently poisons every downstream step — the simulation
 * ends up asking each persona the question "placeholder". We reject such output
 * so the retry loop forces the model to produce a real, content-grounded
 * foundation instead.
 */
function validateFoundation(json: unknown): string | null {
  const r = foundationSchema.safeParse(json);
  if (!r.success) return zodIssues(r.error);
  const f = r.data;

  // Catch literal filler the model sometimes emits when it has nothing to say.
  const filler = /^\s*(placeholder|tbd|n\/?a|todo|lorem ipsum|example)\s*$/i;
  const named = f.personaArchetypes.filter(
    (a) => a.name.trim() && !filler.test(a.name)
  );
  if (named.length < 4) {
    return (
      `personaArchetypes had only ${named.length} real entries (filler/blank ` +
      `names don't count). Produce at least 8 distinct, named archetypes ` +
      `grounded in the content and research briefs.`
    );
  }

  const q = f.questionsToAskPersonas;
  const questions = [
    ...q.basedOnUserGoal,
    ...q.crossQuestions,
    ...q.improvementQuestions,
  ].filter((s) => s.trim() && !filler.test(s));
  if (questions.length < 3) {
    return (
      "questionsToAskPersonas was empty or filler. Produce real, specific " +
      "questions in each of basedOnUserGoal, crossQuestions, and " +
      "improvementQuestions — these are asked verbatim to every persona."
    );
  }

  // Any remaining literal filler anywhere is a sign of a stubbed response.
  const strings = [
    ...f.personaArchetypes.flatMap((a) => [a.name, a.whyRelevant, a.audienceRole]),
    ...questions,
    f.confidence.why,
  ];
  if (strings.some((s) => filler.test(s))) {
    return (
      "Output still contained filler text (e.g. 'placeholder'). Replace every " +
      "field with real values derived from the content and research."
    );
  }

  return null;
}

/** Validator for a persona batch tool call: must parse and return ≥1 persona. */
function validatePersonaBatch(json: unknown): string | null {
  const r = personaBatchSchema.safeParse(json);
  if (!r.success) return zodIssues(r.error);
  if (r.data.personas.length === 0) return "the personas array was empty";
  return null;
}

export async function generatePersonas(
  req: GenerateRequest,
  signal?: AbortSignal,
  onLog?: (line: string) => void
): Promise<{ result: PersonaResult; meta: GenerateMeta }> {
  const startedAt = Date.now();
  const log = makeLogger(startedAt, onLog);
  const tracing = config.langfuse.enabled;

  log(
    `start: model=${config.model} target=${config.personaCount} personas ` +
      `(batchSize=${config.personaBatchSize}) tracing=${tracing}`
  );

  const prompt = await getSystemPrompt();
  log(`system prompt loaded from ${prompt.source}`);
  const filled = fillTemplate(req);

  const root = tracing
    ? startObservation("persona-generation", { input: req })
    : undefined;

  let totalUsage: Usage = { input: 0, output: 0 };
  let totalSearches = 0;

  /* ----------------- Phase 1: web-searched research foundation ----------------- */
  const researchGen = root?.startObservation(
    "research-web-search",
    { model: config.model, input: filled },
    { asType: "generation" }
  );

  log("phase 1: research — parallel web-search scouts + synthesis…");
  const research = await withHeartbeat(log, "phase 1 research", 15000, () =>
    runResearch(prompt.text, filled, foundationJsonSchema, validateFoundation, signal)
  );
  totalUsage = addUsage(totalUsage, research.usage);
  totalSearches += research.searches;
  log(
    `phase 1 done: ${research.searches} web searches, ` +
      `${research.usage.input}in/${research.usage.output}out tokens`
  );

  const foundation = foundationSchema.parse(research.json);
  log(
    `phase 1 parsed: ${foundation.personaArchetypes.length} archetypes, ` +
      `confidence=${foundation.confidence?.level ?? "n/a"}`
  );

  researchGen
    ?.update({
      output: foundation,
      usageDetails: { input: research.usage.input, output: research.usage.output },
      metadata: { searches: research.searches, promptSource: prompt.source },
    })
    .end();

  /* ----------------- Phase 2: parallel persona batches ----------------- */
  const batchSize = Math.max(1, config.personaBatchSize);
  const total = Math.max(1, config.personaCount);
  const numBatches = Math.ceil(total / batchSize);

  const archetypeNames = foundation.personaArchetypes.map((a) => a.name).filter(Boolean);
  const foundationContext = JSON.stringify(
    {
      researchSummary: foundation.researchSummary,
      personaArchetypes: foundation.personaArchetypes,
    },
    null,
    2
  );

  function batchPrompt(batchIndex: number, count: number): string {
    const assigned =
      archetypeNames.length > 0
        ? archetypeNames.filter((_, idx) => idx % numBatches === batchIndex)
        : [];
    const focus =
      assigned.length > 0
        ? `Focus this batch on these archetypes/segments (cover them; closely related segments are fine): ${assigned.join(
            "; "
          )}.`
        : "Cover a distinct slice of the audience segments identified in the research.";
    return [
      filled,
      "",
      "RESEARCH FOUNDATION (use this as the basis — do not contradict it):",
      foundationContext,
      "",
      `Generate exactly ${count} personas grounded in this research and submit them with the ` +
        "submit_personas tool.",
      focus,
      "Each persona must be meaningfully distinct, derived from the research findings, with " +
        "psychographics (traits, beliefs, values, goals) richer than demographics. Do not include " +
        'an "id" field; ids are assigned afterward.',
    ].join("\n");
  }

  async function runBatch(batchIndex: number, count: number): Promise<Persona[]> {
    const input = batchPrompt(batchIndex, count);
    log(`batch ${batchIndex + 1}: requesting ${count} personas…`);
    const gen = root?.startObservation(
      `persona-batch-${batchIndex + 1}`,
      { model: config.model, input },
      { asType: "generation" }
    );
    const res = await runPersonaBatch(
      prompt.text,
      input,
      personaBatchJsonSchema,
      validatePersonaBatch,
      signal
    );
    totalUsage = addUsage(totalUsage, res.usage);

    const parsed = personaBatchSchema.safeParse(res.json);
    const personas = parsed.success ? parsed.data.personas : [];
    if (!parsed.success) {
      log(`batch ${batchIndex + 1}: WARNING parse failed, 0 personas`);
    }
    log(
      `batch ${batchIndex + 1} done: ${personas.length}/${count} personas, ` +
        `${res.usage.input}in/${res.usage.output}out tokens`
    );
    gen
      ?.update({
        output: { count: personas.length },
        usageDetails: { input: res.usage.input, output: res.usage.output },
      })
      .end();
    return personas;
  }

  const batchCounts = Array.from({ length: numBatches }, (_, i) =>
    i === numBatches - 1 ? total - batchSize * (numBatches - 1) : batchSize
  );

  log(`phase 2: running ${numBatches} persona batch(es) in parallel…`);
  const batchResults = await Promise.all(
    batchCounts.map((count, i) =>
      runBatch(i, count).catch((err) => {
        if (signal?.aborted) throw err; // user stopped — abort the whole run
        log(`batch ${i + 1} FAILED: ${err instanceof Error ? err.message : String(err)}`);
        return [] as Persona[];
      })
    )
  );

  let personas: Persona[] = batchResults.flat();
  log(`phase 2 done: ${personas.length}/${total} personas collected`);

  /* Top-up once if we came up short (model returned fewer than requested). */
  if (personas.length < total) {
    const missing = total - personas.length;
    log(`top-up: short by ${missing}, requesting one more batch…`);
    const extra = await runBatch(numBatches, missing).catch((err) => {
      if (signal?.aborted) throw err; // user stopped — abort the whole run
      log(`top-up FAILED: ${err instanceof Error ? err.message : String(err)}`);
      return [] as Persona[];
    });
    personas = personas.concat(extra);
  }

  // Normalize, trim to target, and assign unique sequential ids.
  personas = personas
    .slice(0, total)
    .map((p, i) => personaSchema.parse({ ...p, id: `p${i + 1}` }));

  const result: PersonaResult = {
    researchSummary: foundation.researchSummary,
    personaArchetypes: foundation.personaArchetypes,
    personas,
    questionsToAskPersonas: foundation.questionsToAskPersonas,
    confidence: foundation.confidence,
  };

  const costUsd =
    totalUsage.input * PRICE_INPUT_PER_TOKEN +
    totalUsage.output * PRICE_OUTPUT_PER_TOKEN +
    totalSearches * PRICE_PER_SEARCH;

  const meta: GenerateMeta = {
    promptSource: prompt.source,
    model: config.model,
    usage: totalUsage,
    searches: totalSearches,
    costUsd: Number(costUsd.toFixed(4)),
    elapsedMs: Date.now() - startedAt,
    personaCount: personas.length,
    batches: numBatches,
  };

  root?.update({ output: { meta } }).end();

  log(
    `complete: ${personas.length} personas in ${(meta.elapsedMs / 1000).toFixed(1)}s, ` +
      `${totalSearches} searches, $${meta.costUsd}`
  );

  return { result, meta };
}
