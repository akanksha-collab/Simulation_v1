import OpenAI from "openai";
import { config } from "./config.js";
import { logger } from "./logger.js";
import type { Usage } from "./anthropic.js";

/**
 * Persona simulation runs on an OpenAI-compatible endpoint (Groq serving
 * gpt-oss-120b by default) via the official `openai` SDK. The key is validated
 * lazily (the persona-generation flow doesn't need it) — call
 * `assertOpenAIConfigured()` before the first request.
 */
let client: OpenAI | undefined;

export function assertOpenAIConfigured(): void {
  if (!config.openaiApiKey) {
    throw new Error(
      `Missing GROQ_API_KEY (or OPENAI_API_KEY) — required for /api/simulate (${config.openaiModel}).`
    );
  }
}

export function openaiClient(): OpenAI {
  assertOpenAIConfigured();
  if (!client) {
    client = new OpenAI({
      apiKey: config.openaiApiKey,
      baseURL: config.openaiBaseUrl,
    });
  }
  return client;
}

export interface SimulationCallResult {
  /** Raw JSON string returned by the model (caller validates the shape). */
  content: string;
  usage: Usage;
}

/**
 * One persona's reaction call. Forces JSON output via `response_format` and asks
 * for the shape in the prompt (gpt-oss-120b on Groq supports json_object).
 * Retries once on a transient/parse-adjacent failure.
 */
export async function runSimulationCall(
  system: string,
  user: string,
  label: string,
  signal?: AbortSignal
): Promise<SimulationCallResult> {
  const openai = openaiClient();

  const attempt = async (): Promise<SimulationCallResult> => {
    const res = await openai.chat.completions.create(
      {
        model: config.openaiModel,
        temperature: 0.8,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      { signal }
    );

    const content = res.choices[0]?.message?.content?.trim() ?? "";
    if (!content) {
      throw new Error(`[${label}] empty completion from ${config.openaiModel}`);
    }
    const usage: Usage = {
      input: res.usage?.prompt_tokens ?? 0,
      output: res.usage?.completion_tokens ?? 0,
    };
    return { content, usage };
  };

  try {
    return await attempt();
  } catch (err) {
    // A user-initiated stop is final — don't retry it.
    if (signal?.aborted || (err as { name?: string })?.name === "AbortError") throw err;
    logger.info(
      `[${label}] retrying after error: ${err instanceof Error ? err.message : String(err)}`
    );
    return attempt();
  }
}
