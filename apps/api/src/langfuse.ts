import { LangfuseClient } from "@langfuse/client";
import { config } from "./config.js";
import { logger } from "./logger.js";
import {
  FALLBACK_SYSTEM_PROMPT,
  FALLBACK_SIMULATION_SYSTEM,
  FALLBACK_SIMULATION_USER,
  FALLBACK_REPORT_SYSTEM_PROMPT,
} from "./prompt.js";

let client: LangfuseClient | undefined;

export function langfuseClient(): LangfuseClient | undefined {
  if (!config.langfuse.enabled) return undefined;
  if (!client) client = new LangfuseClient();
  return client;
}

export interface ResolvedPrompt {
  text: string;
  /** The Langfuse prompt object (used to link the prompt to a generation), if any. */
  ref?: unknown;
  source: "langfuse" | "fallback";
}

/**
 * Fetch the persona system prompt from Langfuse, falling back to the local copy
 * if Langfuse is unavailable or the prompt does not exist yet.
 */
export async function getSystemPrompt(): Promise<ResolvedPrompt> {
  const lf = langfuseClient();
  if (!lf) return { text: FALLBACK_SYSTEM_PROMPT, source: "fallback" };

  try {
    const prompt = await lf.prompt.get(config.langfuse.promptName);
    const text = prompt.compile();
    if (typeof text === "string" && text.trim().length > 0) {
      return { text, ref: prompt, source: "langfuse" };
    }
    logger.warn("[langfuse] prompt fetched but empty; using fallback");
  } catch (err) {
    logger.warn(
      { err },
      `[langfuse] could not fetch prompt "${config.langfuse.promptName}"; using fallback`
    );
  }
  return { text: FALLBACK_SYSTEM_PROMPT, source: "fallback" };
}

/**
 * Fetch the report-generation system prompt from Langfuse, falling back to the
 * local copy if Langfuse is unavailable or the prompt does not exist yet.
 */
export async function getReportPrompt(): Promise<ResolvedPrompt> {
  const lf = langfuseClient();
  if (!lf) return { text: FALLBACK_REPORT_SYSTEM_PROMPT, source: "fallback" };

  try {
    const prompt = await lf.prompt.get(config.langfuse.reportPromptName);
    const text = prompt.compile();
    if (typeof text === "string" && text.trim().length > 0) {
      return { text, ref: prompt, source: "langfuse" };
    }
    logger.warn("[langfuse] report prompt fetched but empty; using fallback");
  } catch (err) {
    logger.warn(
      { err },
      `[langfuse] could not fetch report prompt "${config.langfuse.reportPromptName}"; using fallback`
    );
  }
  return { text: FALLBACK_REPORT_SYSTEM_PROMPT, source: "fallback" };
}

export interface ResolvedSimulationPrompt {
  /** Raw template with {{persona}} placeholder; substituted per persona in code. */
  system: string;
  /** Raw template with {{content}} and {{questions}} placeholders. */
  user: string;
  source: "langfuse" | "fallback";
}

/**
 * Fetch the persona-simulation chat prompt (system + user messages) from Langfuse,
 * returning the RAW templates (placeholders intact) so callers substitute
 * {{persona}}/{{content}}/{{questions}} per persona. Falls back to the bundled
 * copies if Langfuse is unavailable or the prompt does not exist yet.
 */
export async function getSimulationPrompt(): Promise<ResolvedSimulationPrompt> {
  const fallback: ResolvedSimulationPrompt = {
    system: FALLBACK_SIMULATION_SYSTEM,
    user: FALLBACK_SIMULATION_USER,
    source: "fallback",
  };

  const lf = langfuseClient();
  if (!lf) return fallback;

  try {
    const prompt = await lf.prompt.get(config.langfuse.simulationPromptName, {
      type: "chat",
    });
    // `.prompt` is the uncompiled chat template: [{ role, content }, ...].
    const messages = (prompt.prompt ?? []) as Array<{
      role?: string;
      content?: string;
    }>;
    const system = messages.find((m) => m.role === "system")?.content?.trim() ?? "";
    const user = messages.find((m) => m.role === "user")?.content?.trim() ?? "";
    if (system && user) {
      return { system, user, source: "langfuse" };
    }
    logger.warn(
      "[langfuse] simulation prompt fetched but missing system/user message; using fallback"
    );
  } catch (err) {
    logger.warn(
      { err },
      `[langfuse] could not fetch simulation prompt "${config.langfuse.simulationPromptName}"; using fallback`
    );
  }
  return fallback;
}
