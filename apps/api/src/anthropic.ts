import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { logger } from "./logger.js";

// `timeout` aborts a stalled request (e.g. a half-open stream after the network
// drops) instead of letting it hang indefinitely. `maxRetries` lets the SDK
// transparently retry connection errors raised *before* the stream starts; we
// add our own retry around the stream itself (see withNetworkRetry) for failures
// that surface mid-stream, which the SDK does not retry.
export const anthropic = new Anthropic({
  apiKey: config.anthropicApiKey,
  timeout: config.anthropicTimeoutMs,
  maxRetries: 2,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * True for transient network failures worth retrying: a socket terminated
 * mid-stream (undici "terminated"), a connection reset/refused, a DNS blip, or a
 * request timeout. Deliberately excludes HTTP-level errors (4xx/5xx with a
 * status) — those are the SDK's job and rarely fixed by a blind retry.
 */
/**
 * True for a client-initiated abort (the user hit Stop). These must never be
 * retried or swallowed as a transient network blip — they propagate straight up
 * so the whole run tears down promptly.
 */
function isAbortError(err: unknown): boolean {
  if (err instanceof Anthropic.APIUserAbortError) return true;
  const e = err as { name?: string };
  return e?.name === "AbortError";
}

function isRetryableNetworkError(err: unknown): boolean {
  if (err instanceof Anthropic.APIConnectionError) return true;
  const e = err as { message?: string; name?: string; code?: string; cause?: { code?: string } };
  const code = e?.code ?? e?.cause?.code ?? "";
  if (["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "UND_ERR_SOCKET"].includes(code))
    return true;
  const msg = (e?.message ?? "").toLowerCase();
  return (
    e?.name === "APIConnectionTimeoutError" ||
    msg.includes("terminated") ||
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("fetch failed")
  );
}

/**
 * Run an Anthropic call, retrying transient network failures with exponential
 * backoff. A mid-stream "terminated" (the failure mode that killed all 5 persona
 * batches at once when the network dropped) is retried instead of bubbling up and
 * failing the whole batch. Non-network errors propagate immediately.
 */
async function withNetworkRetry<T>(
  op: () => Promise<T>,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  const maxRetries = Math.max(0, config.anthropicMaxNetworkRetries);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      // A user-initiated stop is final — never retry it, never back off.
      if (signal?.aborted || isAbortError(err)) throw err;
      if (attempt >= maxRetries || !isRetryableNetworkError(err)) throw err;
      const backoffMs = Math.min(30000, 1000 * 2 ** attempt); // 1s, 2s, 4s, 8s, … capped 30s
      const reason = err instanceof Error ? err.message : String(err);
      logger.info(
        `[${label}] network error (${reason}); retry ${attempt + 1}/${maxRetries} in ${backoffMs}ms`
      );
      await sleep(backoffMs);
    }
  }
  throw lastErr;
}

/**
 * Stream a message to completion. Streaming keeps the connection active for the
 * whole turn (a non-streaming web_search turn sends no bytes until every search
 * finishes, which stalls/hangs long requests) and lets us log each web_search as
 * it happens instead of guessing. Returns the assembled final Message.
 *
 * Wrapped in withNetworkRetry so a transient socket termination retries the whole
 * turn rather than failing the caller.
 */
async function streamToMessage(
  params: Anthropic.MessageCreateParamsNonStreaming,
  label: string,
  signal?: AbortSignal
): Promise<Anthropic.Message> {
  return withNetworkRetry(async () => {
    const stream = anthropic.messages.stream(
      params as unknown as Anthropic.MessageStreamParams,
      { signal }
    );
    stream.on("contentBlock", (block) => {
      if (
        block.type === "server_tool_use" &&
        (block as { name?: string }).name === "web_search"
      ) {
        const q = (block as { input?: { query?: string } }).input?.query;
        logger.info(`[${label}] web_search → ${typeof q === "string" ? q : "(query)"}`);
      }
    });
    return stream.finalMessage();
  }, label, signal);
}

export interface Usage {
  input: number;
  output: number;
}

const ZERO: Usage = { input: 0, output: 0 };

function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output };
}

function usageOf(message: Anthropic.Message): Usage {
  const u = message.usage;
  return {
    input:
      (u.input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0),
    output: u.output_tokens ?? 0,
  };
}

function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function countSearches(message: Anthropic.Message): number {
  return message.content.filter(
    (b) => b.type === "server_tool_use" && (b as { name?: string }).name === "web_search"
  ).length;
}

/**
 * Force a single structured tool call and return its (schema-valid) input.
 *
 * `tool_choice` pins the model to one `strict`-schema tool, so the response's
 * tool_use.input is guaranteed by Claude to match the schema exactly — no prose
 * to strip, no JSON to parse, and no truncation-into-garbage (the failure mode
 * that crashed the old JSON-by-instruction path). Because the prompt no longer
 * needs to describe the output shape, callers pass only the task.
 *
 * Forcing a tool is incompatible with extended thinking, so these calls run
 * without `thinking`.
 */
async function runStructuredTool(
  opts: {
    system: string;
    userText: string;
    maxTokens: number;
    toolName: string;
    toolDescription: string;
    schema: unknown;
    effort?: string;
    /** Max attempts before giving up (default 3). */
    maxAttempts?: number;
    /**
     * Validate the tool input. Return null if valid, or an error string
     * describing what's wrong (fed back to the model on the retry). `strict`
     * tool use only guarantees the shape when the call *completes* — a
     * max_tokens truncation or a non-enforced response can still yield partial
     * or off-schema input, so callers validate and we retry on failure.
     */
    validate?: (json: unknown) => string | null;
    /** Aborts the in-flight request and stops the retry loop when fired. */
    signal?: AbortSignal;
  },
  label: string
): Promise<{ json: unknown; usage: Usage }> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  let usage = ZERO;
  let lastError = "";
  let lastWasTruncation = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    opts.signal?.throwIfAborted();
    const messages: Anthropic.MessageParam[] = [
      { role: "user", content: opts.userText },
    ];
    if (attempt > 1) {
      // A truncation means the model produced TOO MUCH, not the wrong shape — a
      // generic "be concise" plea just truncates again (the identical-failure
      // loop). So when the last failure was max_tokens, force a hard shrink:
      // demand the minimum viable output rather than merely "concise".
      const fix = lastWasTruncation
        ? `Your previous ${opts.toolName} call was cut off because the output was FAR ` +
          `too long. Produce the MINIMUM viable output: the fewest array items allowed, ` +
          `each string a single short sentence, no elaboration. A small complete result ` +
          `is required; a large truncated one is useless.`
        : `Your previous ${opts.toolName} tool call was rejected: ${lastError}. ` +
          `Call ${opts.toolName} again with COMPLETE input that matches the schema ` +
          `exactly (every field present and of the correct type). Keep each field ` +
          `concise so the whole structure fits within the token limit.`;
      messages.push({ role: "user", content: fix });
    }

    const response = await streamToMessage(
      {
        model: config.model,
        max_tokens: opts.maxTokens,
        system: opts.system,
        ...(opts.effort ? { output_config: { effort: opts.effort } } : {}),
        tools: [
          {
            name: opts.toolName,
            description: opts.toolDescription,
            input_schema: opts.schema,
            strict: true,
          },
        ],
        tool_choice: { type: "tool", name: opts.toolName },
        messages,
      } as unknown as Anthropic.MessageCreateParamsNonStreaming,
      label,
      opts.signal
    );
    usage = addUsage(usage, usageOf(response));

    if (response.stop_reason === "max_tokens") {
      lastError = "the tool input was truncated (hit max_tokens)";
      lastWasTruncation = true;
      logger.info(`[${label}] attempt ${attempt}/${maxAttempts}: ${lastError}`);
      continue;
    }
    lastWasTruncation = false;

    const block = response.content.find(
      (b): b is Anthropic.ToolUseBlock =>
        b.type === "tool_use" && (b as { name?: string }).name === opts.toolName
    );
    if (!block) {
      lastError = `model returned no ${opts.toolName} tool call`;
      logger.info(`[${label}] attempt ${attempt}/${maxAttempts}: ${lastError}`);
      continue;
    }

    if (opts.validate) {
      const err = opts.validate(block.input);
      if (err) {
        lastError = err;
        logger.info(
          `[${label}] attempt ${attempt}/${maxAttempts}: validation failed — ${err}`
        );
        continue;
      }
    }

    return { json: block.input, usage };
  }

  throw new Error(`[${label}] failed after ${maxAttempts} attempts: ${lastError}`);
}

/* --------------------------- Foundation (web search) --------------------------- */

export interface ResearchResult {
  json: unknown;
  usage: Usage;
  searches: number;
}

/**
 * Drive a streaming tool turn to completion, following pause_turn continuations
 * (server-side tools can yield mid-turn). Returns assembled text + usage + #searches.
 */
async function runToolLoop(
  params: Anthropic.MessageCreateParamsNonStreaming,
  label: string,
  signal?: AbortSignal
): Promise<{ text: string; usage: Usage; searches: number }> {
  const messages = [...((params.messages ?? []) as Anthropic.MessageParam[])];
  let usage = ZERO;
  let searches = 0;
  let response = await streamToMessage({ ...params, messages }, label, signal);
  usage = addUsage(usage, usageOf(response));
  searches += countSearches(response);

  let cont = 0;
  while (response.stop_reason === "pause_turn" && cont < 4) {
    signal?.throwIfAborted();
    messages.push({ role: "assistant", content: response.content });
    response = await streamToMessage({ ...params, messages }, label, signal);
    usage = addUsage(usage, usageOf(response));
    searches += countSearches(response);
    cont++;
  }
  return { text: textOf(response), usage, searches };
}

/** Distinct research angles, each handled by its own parallel scout call. */
const SCOUT_THEMES = [
  "Competitors and similar products/launches/ads/announcements: what they did, how the " +
    "public reacted, current trends, and competitive context.",
  "The audience itself: distinct segments and their psychographics — motivations, beliefs, " +
    "values, goals, and the objections or hesitations that hold them back.",
  "Reach and credibility: platform-specific behavior, where this audience pays attention, " +
    "and the trust/credibility factors that influence them.",
];

/**
 * Research foundation in two stages:
 *   1. Parallel web-search "scouts" — one per theme, fired concurrently so the
 *      searches (server-side, sequential *within* a call) run in parallel
 *      *across* calls. Each returns a short cited brief.
 *   2. A single synthesis call that merges the briefs into the foundation via a
 *      forced structured tool, so the output shape is enforced by the schema.
 */
export async function runResearch(
  system: string,
  userText: string,
  foundationJsonSchema: unknown,
  validateFoundation?: (json: unknown) => string | null,
  signal?: AbortSignal
): Promise<ResearchResult> {
  let usage = ZERO;
  let searches = 0;

  /* ---- Stage 1: parallel scouts ---- */
  const perScout = Math.max(1, Math.ceil(config.webSearchMaxUses / SCOUT_THEMES.length));
  const scouts = await Promise.all(
    SCOUT_THEMES.map((theme, i) => {
      const params = {
        // A scout runs a few web searches and writes a cited brief that feeds the
        // synthesis — the foundation (and therefore the downstream personas) is
        // only as rich as these briefs, so the budget is sized to allow real
        // psychographic depth, not just headlines, while staying well below the
        // 64k ceiling that drove phase-1 latency. Adaptive thinking is ON: it
        // deepens the audience reasoning in the brief (the quality edge of the
        // original research). Because thinking and the brief share the output
        // budget, max_tokens is sized to fit BOTH — too small a cap lets thinking
        // consume it all and return an empty brief.
        model: config.model,
        max_tokens: config.researchScoutMaxTokens,
        system,
        thinking: { type: "adaptive" },
        tools: [
          // Classic direct web search (returns results inline). NOT web_search_20260209,
          // which is an agentic code-execution search whose Python/bash sandbox is
          // uncapped by max_uses/max_tokens and loops indefinitely on analytical input.
          { type: "web_search_20250305", name: "web_search", max_uses: perScout },
        ],
        messages: [
          {
            role: "user",
            content:
              userText +
              "\n\n---\nResearch ONLY this angle using web_search, then write a focused brief " +
              "of concrete findings with sources (names or URLs):\n" +
              theme +
              "\nGo deep, not broad: 8-12 specific bullet points (one or two sentences each) " +
              "with real detail — named segments, motivations, beliefs, objections, conversion " +
              "triggers, and concrete numbers where available. Prefer real, current sources. " +
              "Output the brief as plain text — no JSON.",
          },
        ],
      } as unknown as Anthropic.MessageCreateParamsNonStreaming;
      return runToolLoop(params, `scout-${i + 1}`, signal).catch((err) => {
        // Propagate a user-initiated stop; only swallow genuine scout failures.
        if (signal?.aborted || isAbortError(err)) throw err;
        logger.info(
          `[scout-${i + 1}] FAILED: ${err instanceof Error ? err.message : String(err)}`
        );
        return { text: "", usage: ZERO, searches: 0 };
      });
    })
  );

  for (const s of scouts) {
    usage = addUsage(usage, s.usage);
    searches += s.searches;
  }
  const briefs = scouts
    .map((s, i) => `## Research brief ${i + 1}\n${s.text || "(no findings)"}`)
    .join("\n\n");

  /* ---- Stage 2: synthesis via a forced structured tool ----
     The submit_foundation tool's strict schema enforces the output shape, so
     the model can't emit prose, markdown, or truncated/unparseable JSON. A real
     foundation (10-14 rich archetypes + a few short arrays) is only ~3-4k
     tokens, so researchSynthesisMaxTokens (12k) is generous headroom, NOT a
     content cap — it exists purely so a degenerate runaway can't fill the
     model's full 64k ceiling and truncate mid-JSON (then retry the whole
     budget), which is what made this step take minutes. Content richness is
     governed by the prompt, not the token ceiling: we ask for many distinct,
     behaviorally-described archetypes because the personas generated downstream
     are only as good as this foundation. */
  const synthInstruction =
    "\n\nRESEARCH BRIEFS (synthesize these into the foundation; cite sources where relevant):\n" +
    briefs +
    "\n\n---\nSynthesize the briefs into the audience foundation and submit it with the " +
    "submit_foundation tool. Produce 10 to 14 personaArchetypes covering distinct audience " +
    "segments — maximize meaningful variety (by motivation, life-stage, buying behavior, and " +
    "objection), not overlapping restatements of the same persona. For each archetype, make " +
    "whyRelevant a rich, behavioral description (2-4 sentences covering motivations, beliefs, " +
    "and what would convert or lose them) and audienceRole a sharp strategic label. Ground " +
    "them in the briefs where available; where the briefs are thin, infer realistic segments " +
    "directly from the CONTENT and goal above (lower the confidence level accordingly). " +
    "Populate researchSummary (6-8 specific items per array, one or two sentences each) and " +
    "questionsToAskPersonas (5-6 questions per list). NEVER emit filler such as 'placeholder', " +
    "'TBD', or 'N/A' — every field must carry real content. Do NOT include personas.";

  const synth = await runStructuredTool(
    {
      system,
      userText: userText + synthInstruction,
      maxTokens: config.researchSynthesisMaxTokens,
      toolName: "submit_foundation",
      toolDescription:
        "Submit the synthesized audience research foundation: research summary, persona " +
        "archetypes, questions to ask the personas, and a confidence assessment.",
      schema: foundationJsonSchema,
      validate: validateFoundation,
      signal,
    },
    "research-synthesis"
  );
  usage = addUsage(usage, synth.usage);

  return { json: synth.json, usage, searches };
}

/* ----------------------------- Persona batch ----------------------------- */

export interface BatchResult {
  json: unknown;
  usage: Usage;
}

/**
 * Persona batch call: a forced structured tool guarantees the returned personas
 * match the schema exactly. Claude's tool schema enforces the shape, so the
 * prompt carries no JSON-format instructions.
 */
export async function runPersonaBatch(
  system: string,
  userText: string,
  jsonSchema: unknown,
  validatePersonas?: (json: unknown) => string | null,
  signal?: AbortSignal
): Promise<BatchResult> {
  return runStructuredTool(
    {
      system,
      userText,
      maxTokens: config.maxOutputTokens,
      toolName: "submit_personas",
      toolDescription:
        "Submit the generated personas grounded in the research foundation.",
      schema: jsonSchema,
      effort: "low",
      validate: validatePersonas,
      signal,
    },
    "persona-batch"
  );
}

/* ----------------------------- Report ----------------------------- */

export interface ReportResult {
  json: unknown;
  usage: Usage;
}

/**
 * Report call: a forced structured tool guarantees the returned report matches
 * the schema exactly. The strict schema enforces the shape, so the prompt only
 * describes the analysis task. No `effort` override — the report benefits from
 * the model's default reasoning over all 50 reactions.
 */
export async function runReport(
  system: string,
  userText: string,
  jsonSchema: unknown,
  validateReport?: (json: unknown) => string | null,
  signal?: AbortSignal
): Promise<ReportResult> {
  return runStructuredTool(
    {
      system,
      userText,
      maxTokens: config.maxOutputTokens,
      toolName: "submit_report",
      toolDescription:
        "Submit the audience-insights report: overall goal-achievement score, " +
        "strengths, prioritized improvements, and key findings.",
      schema: jsonSchema,
      validate: validateReport,
      signal,
    },
    "report-generation"
  );
}
