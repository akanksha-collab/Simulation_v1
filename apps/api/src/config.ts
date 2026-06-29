import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v.trim();
}

function optional(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : fallback;
}

/**
 * Parse an env var as a finite, positive number, falling back to `fallback`
 * when unset. Fails fast on non-numeric or out-of-range input so a typo can't
 * silently become NaN and propagate into Multer limits or concurrency pools.
 */
function positiveNumber(name: string, fallback: string): number {
  const raw = optional(name, fallback);
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(
      `Invalid environment variable ${name}="${raw}": expected a finite positive number`
    );
  }
  return n;
}

export const config = {
  anthropicApiKey: required("ANTHROPIC_API_KEY"),
  model: "claude-sonnet-4-6",
  // Output-token ceiling for every Anthropic call, set to the model's full
  // supported output (Sonnet 4.6 = 64000). These calls all stream, so a high
  // ceiling carries no HTTP-timeout risk — it's purely a guard against the model
  // truncating a large structured tool input mid-JSON (the max_tokens failure
  // that killed research-synthesis). max_tokens is a ceiling, not a target: the
  // model still stops naturally at end_turn. Keep this at the model's max if you
  // change `model` above.
  maxOutputTokens: Number(optional("MAX_OUTPUT_TOKENS", "64000")),

  // Phase-1 research output budgets. Deliberately well below maxOutputTokens:
  // phase-1 latency is dominated by output-token generation, not by the
  // (server-side) web searches, which finish in seconds. The scout budget must
  // hold BOTH its adaptive thinking and the resulting brief — sized for real
  // psychographic depth without returning to the 64k ceiling that caused the
  // multi-minute stall. The synthesis budget is generous headroom for a rich
  // 10-14 archetype foundation (~3-4k tokens), there only to stop a degenerate
  // runaway from filling 64k and truncating mid-JSON (then retrying the budget).
  researchScoutMaxTokens: 8000,
  researchSynthesisMaxTokens: 12000,

  // Persona simulation provider (OpenAI-compatible). Defaults to Groq serving
  // the open-weight gpt-oss-120b. The key is optional at boot so the
  // persona-generation flow runs without it; simulate() validates its presence
  // at call time. GROQ_API_KEY is preferred; OPENAI_API_KEY is a fallback for
  // pointing the same step at OpenAI's first-party API.
  openaiApiKey:
    process.env.GROQ_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || "",
  openaiBaseUrl: optional("OPENAI_BASE_URL", "https://api.groq.com/openai/v1"),
  openaiModel: optional("OPENAI_MODEL", "openai/gpt-oss-120b"),
  // Max in-flight simulation calls ("parallelise according to model limit").
  simulateConcurrency: Number(optional("SIMULATE_CONCURRENCY", "8")),

  // Phase 0 (media → text extraction). Documents (PDF/DOCX/CSV/XLSX/TXT) are
  // parsed locally with no LLM call; only images and video (and scanned,
  // text-less PDFs) are sent to Gemini, which is the one model here that reads
  // image AND video. The key is optional at boot — extractMedia asserts it only
  // when an image/video actually needs describing, so document-only runs work
  // without it.
  geminiApiKey:
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || "",
  geminiModel: optional("GEMINI_MODEL", "gemini-2.5-flash"),
  // Per-file size cap and max attachments accepted by /api/generate.
  mediaMaxFileMb: positiveNumber("MEDIA_MAX_FILE_MB", "100"),
  mediaMaxFiles: positiveNumber("MEDIA_MAX_FILES", "10"),
  // Max in-flight extraction calls.
  extractConcurrency: positiveNumber("EXTRACT_CONCURRENCY", "4"),

  langfuse: {
    publicKey: process.env.LANGFUSE_PUBLIC_KEY?.trim() ?? "",
    secretKey: process.env.LANGFUSE_SECRET_KEY?.trim() ?? "",
    baseUrl: optional("LANGFUSE_BASE_URL", "https://cloud.langfuse.com"),
    promptName: optional("LANGFUSE_PROMPT_NAME", "audience-persona-research"),
    simulationPromptName: optional(
      "LANGFUSE_SIMULATION_PROMPT_NAME",
      "persona-simulation"
    ),
    reportPromptName: optional("LANGFUSE_REPORT_PROMPT_NAME", "audience-report"),
    get enabled(): boolean {
      return !!(this.publicKey && this.secretKey);
    },
  },

  // MongoDB persistence. Every /api/generate run is saved best-effort to the
  // `runs` collection; the History view reads it back. Defaults target a local
  // mongod; point MONGODB_URI at Atlas to use a cloud cluster instead.
  mongoUri: optional("MONGODB_URI", "mongodb://127.0.0.1:27017"),
  mongoDbName: optional("MONGODB_DB", "persona_research"),

  // Optional app password. When set, /api/* routes require a Bearer token from
  // POST /api/auth/login. Leave unset for open access (local dev).
  appPassword: optional("APP_PASSWORD", ""),

  port: Number(optional("PORT", "8787")),
  personaCount: Number(optional("PERSONA_COUNT", "50")),
  personaBatchSize: Number(optional("PERSONA_BATCH_SIZE", "10")),

  // Phase-1 research is serialized: each web search is a round trip the model
  // waits on, so this is the main lever on phase-1 latency. Lower = faster.
  webSearchMaxUses: Number(optional("WEB_SEARCH_MAX_USES", "5")),

  // Per-request ceiling for an Anthropic call. A stalled/half-open stream (e.g.
  // the network drops mid-turn) is aborted after this instead of hanging
  // indefinitely, so it can be retried. 5 min leaves headroom for slow
  // web-search turns while still capping runaway hangs.
  anthropicTimeoutMs: Number(optional("ANTHROPIC_TIMEOUT_MS", "300000")),
  // How many times to retry a single Anthropic call on a transient network
  // error (terminated socket, connection reset, timeout) before giving up.
  anthropicMaxNetworkRetries: Number(optional("ANTHROPIC_MAX_NETWORK_RETRIES", "4")),
};

// Langfuse SDK reads these from the environment directly.
if (config.langfuse.enabled) {
  process.env.LANGFUSE_PUBLIC_KEY = config.langfuse.publicKey;
  process.env.LANGFUSE_SECRET_KEY = config.langfuse.secretKey;
  process.env.LANGFUSE_BASE_URL = config.langfuse.baseUrl;
}
