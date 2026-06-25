import { startObservation } from "@langfuse/tracing";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { getSimulationPrompt } from "./langfuse.js";
import { runSimulationCall, assertOpenAIConfigured } from "./openai.js";
import type { Usage } from "./anthropic.js";
import {
  simulationModelOutputSchema,
  type Persona,
  type SimulateRequest,
  type SimulateResult,
  type SimulationResponse,
} from "./schemas.js";

// gpt-oss-120b on Groq pricing (USD per token). Verify against current Groq
// pricing; update if it changes.
const PRICE_INPUT_PER_TOKEN = 0.15 / 1_000_000;
const PRICE_OUTPUT_PER_TOKEN = 0.75 / 1_000_000;

export interface SimulateMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: Usage;
  costUsd: number;
  elapsedMs: number;
  personaCount: number;
  succeeded: number;
  failed: number;
  concurrency: number;
}

function makeLogger(startedAt: number, onLog?: (line: string) => void) {
  return (msg: string) => {
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
    const line = `[simulate +${secs}s] ${msg}`;
    logger.info(line);
    onLog?.(line);
  };
}

function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output };
}

/** Render a persona as readable text for the {{persona}} prompt variable. */
function renderPersona(p: Persona): string {
  const age =
    p.identity.ageRange.length === 2
      ? `${p.identity.ageRange[0]}–${p.identity.ageRange[1]}`
      : p.identity.ageRange.join("–");
  const list = (label: string, items: string[]) =>
    items.length ? `${label}: ${items.join("; ")}` : "";
  return [
    `Name: ${p.name}`,
    `Archetype: ${p.archetype}`,
    `Age: ${age}`,
    `Location: ${p.identity.location}`,
    `Role: ${p.identity.role}`,
    `Life stage: ${p.identity.lifeStage}`,
    "",
    `Bio: ${p.bio}`,
    "",
    list("Traits", p.mindset.traits),
    list("Beliefs", p.mindset.beliefs),
    list("Values", p.mindset.values),
    list("Goals", p.mindset.goals),
    "",
    list("Channels", p.behavior.channels),
    list("Habits", p.behavior.habits),
    p.behavior.knowledgeLevel ? `Knowledge level: ${p.behavior.knowledgeLevel}` : "",
    "",
    list("Needs", p.needs),
    list("Pain points", p.painPoints),
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** Flatten the three question categories into one continuous numbered list. */
function flattenQuestions(q: SimulateRequest["questions"]): string {
  const all = [
    ...q.basedOnUserGoal,
    ...q.crossQuestions,
    ...q.improvementQuestions,
  ].filter((s) => s.trim() !== "");
  return all.map((question, i) => `${i + 1}. ${question}`).join("\n");
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) =>
    key in vars ? vars[key] : `{{${key}}}`
  );
}

/**
 * Run `tasks` with at most `limit` in flight at once (bounded concurrency = the
 * OpenAI rate-limit lever). Results are returned in input order; a task that throws
 * propagates so the caller can record it as a failed entry.
 */
async function withConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      // Stop pulling new work once the run has been cancelled.
      if (signal?.aborted) return;
      const i = next++;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(lanes);
}

export async function simulate(
  req: SimulateRequest,
  signal?: AbortSignal,
  onLog?: (line: string) => void
): Promise<{ result: SimulateResult; meta: SimulateMeta }> {
  assertOpenAIConfigured();

  const startedAt = Date.now();
  const log = makeLogger(startedAt, onLog);
  const tracing = config.langfuse.enabled;
  const concurrency = Math.max(1, config.simulateConcurrency);

  log(
    `start: model=${config.openaiModel} personas=${req.personas.length} ` +
      `concurrency=${concurrency} tracing=${tracing}`
  );

  const prompt = await getSimulationPrompt();
  log(`simulation prompt loaded from ${prompt.source}`);

  const questionsText = flattenQuestions(req.questions);

  const root = tracing
    ? startObservation("persona-simulation", {
        input: { personaCount: req.personas.length },
      })
    : undefined;

  let totalUsage: Usage = { input: 0, output: 0 };
  const responses: SimulationResponse[] = new Array(req.personas.length);

  await withConcurrency(req.personas, concurrency, async (persona, i) => {
    const label = `persona-${persona.id || i + 1}`;
    const system = fill(prompt.system, { persona: renderPersona(persona) });
    const user = fill(prompt.user, {
      content: req.content,
      questions: questionsText,
    });

    const gen = root?.startObservation(
      label,
      { model: config.openaiModel, input: { persona: persona.name } },
      { asType: "generation" }
    );

    try {
      const { content, usage } = await runSimulationCall(system, user, label, signal);
      totalUsage = addUsage(totalUsage, usage);

      let parsedOutput;
      try {
        parsedOutput = simulationModelOutputSchema.parse(JSON.parse(content));
      } catch {
        throw new Error("model returned unparseable / off-schema JSON");
      }

      responses[i] = {
        personaId: persona.id,
        personaName: persona.name,
        answers: parsedOutput.answers,
        overallReaction: parsedOutput.overallReaction,
        sentiment: parsedOutput.sentiment,
      };
      gen
        ?.update({
          output: { sentiment: parsedOutput.sentiment, answers: parsedOutput.answers.length },
          usageDetails: { input: usage.input, output: usage.output },
        })
        .end();
      log(`${label} done: ${parsedOutput.answers.length} answers, ${parsedOutput.sentiment}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`${label} FAILED: ${message}`);
      responses[i] = {
        personaId: persona.id,
        personaName: persona.name,
        answers: [],
        overallReaction: "",
        sentiment: "mixed",
        error: message,
      };
      gen?.update({ output: { error: message } }).end();
    }
  }, signal);

  const failed = responses.filter((r) => r.error).length;
  const succeeded = responses.length - failed;

  const costUsd =
    totalUsage.input * PRICE_INPUT_PER_TOKEN +
    totalUsage.output * PRICE_OUTPUT_PER_TOKEN;

  const meta: SimulateMeta = {
    promptSource: prompt.source,
    model: config.openaiModel,
    usage: totalUsage,
    costUsd: Number(costUsd.toFixed(6)),
    elapsedMs: Date.now() - startedAt,
    personaCount: req.personas.length,
    succeeded,
    failed,
    concurrency,
  };

  root?.update({ output: { meta } }).end();

  log(
    `complete: ${succeeded}/${responses.length} ok in ${(meta.elapsedMs / 1000).toFixed(1)}s, ` +
      `$${meta.costUsd}`
  );

  return { result: { responses }, meta };
}
