import { readFile } from "node:fs/promises";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
  FileState,
  type Part,
} from "@google/genai";
import { config } from "./config.js";
import { logger } from "./logger.js";
import type { Usage } from "./anthropic.js";

/**
 * Phase-0 media → text via Gemini. This is the ONE model in the pipeline that
 * reads both image and video, so anything the local document parsers can't
 * handle (images, video, and scanned/text-less PDFs) is described here into
 * plain text that the rest of the pipeline — including the text-only gpt-oss
 * simulation — can consume.
 *
 * The key is validated lazily: document-only runs never touch Gemini, so we
 * only assert it when an image/video actually needs describing.
 */

// gemini-2.5-flash pricing (approximate, USD per token). Adjust if the model or
// Google's pricing changes; these drive the displayed extraction cost only.
const GEMINI_INPUT_PER_TOKEN = 0.3 / 1_000_000;
const GEMINI_OUTPUT_PER_TOKEN = 2.5 / 1_000_000;

// Files larger than this are uploaded via the Files API rather than inlined as
// base64 (inline data must fit within the ~20MB request limit). Video always
// uses the Files API regardless of size.
const INLINE_MAX_BYTES = 15 * 1024 * 1024;

let client: GoogleGenAI | undefined;

/**
 * Non-recoverable configuration/infrastructure failure (e.g. a missing API
 * key). Re-uploading the attachment can't fix it, so callers should let it fail
 * the job rather than masking it as unreadable attachment text.
 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function assertGeminiConfigured(): void {
  if (!config.geminiApiKey) {
    throw new ConfigError(
      "Missing GEMINI_API_KEY (or GOOGLE_API_KEY) — required to describe " +
        "image/video attachments (and scanned PDFs) in Phase 0."
    );
  }
}

function geminiClient(): GoogleGenAI {
  assertGeminiConfigured();
  if (!client) client = new GoogleGenAI({ apiKey: config.geminiApiKey });
  return client;
}

/** Cost of a Gemini call from its token usage. */
function costOf(usage: Usage): number {
  return (
    usage.input * GEMINI_INPUT_PER_TOKEN + usage.output * GEMINI_OUTPUT_PER_TOKEN
  );
}

const EXTRACTION_INSTRUCTIONS = `You are a meticulous media analyst preparing source material for downstream audience-research models that CANNOT see images or video — they only receive your text. Convert the attached file into a faithful, self-contained text description so those models can reason about it as if they had seen it themselves.

Describe ONLY what is actually present. Do not invent, infer intent, evaluate, or give marketing advice. Be specific and concrete.

Cover, where applicable:
- Type & format: image vs video; orientation; duration (video).
- All visible/spoken text transcribed verbatim — headlines, captions, logos, on-screen copy, CTAs, prices, fine print, voiceover/dialogue.
- Visual subject: people (count, apparent role, expression, actions), products, objects, setting, branding.
- Composition & style: layout, color palette, typography, mood/tone.
- Video only: narrate the sequence of scenes/shots in order, with approximate timestamps and any audio (music, voiceover, sound cues).
- Data/documents (charts, tables, scanned PDFs): transcribe figures, labels, axes, and the table/structure as text.

Output plain text (use short headings/bullets). No preamble, no conclusions — just the description. If part of the file is unreadable, say so plainly.`;

export interface DescribeResult {
  text: string;
  usage: Usage;
  /** USD cost for this single call, derived from token usage. */
  costUsd: number;
}

interface MediaFile {
  path: string;
  mimeType: string;
  originalName: string;
  /** File size in bytes (used to choose inline vs Files API). */
  sizeBytes: number;
}

/** Wait for an uploaded file to finish processing (videos need this). */
async function waitForActive(
  ai: GoogleGenAI,
  fileName: string,
  signal?: AbortSignal
): Promise<void> {
  // Poll up to ~2 minutes; large videos take a while to become ACTIVE.
  for (let i = 0; i < 60; i++) {
    signal?.throwIfAborted();
    const f = await ai.files.get({ name: fileName });
    if (f.state === FileState.ACTIVE) return;
    if (f.state === FileState.FAILED) {
      throw new Error(`Gemini failed to process uploaded file ${fileName}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Gemini file ${fileName} did not become ACTIVE in time`);
}

/**
 * Describe one image/video/scanned-PDF into text. Small files are inlined as
 * base64; larger files and all video go through the Files API. Retries once on
 * a transient failure (mirrors runSimulationCall).
 */
export async function describeMedia(
  file: MediaFile,
  fieldLabel: string,
  label: string,
  signal?: AbortSignal
): Promise<DescribeResult> {
  const ai = geminiClient();
  const lead = `This is the user's "${fieldLabel}". ${EXTRACTION_INSTRUCTIONS}`;
  const isVideo = file.mimeType.startsWith("video/");
  const useFilesApi = isVideo || file.sizeBytes > INLINE_MAX_BYTES;

  const attempt = async (): Promise<DescribeResult> => {
    signal?.throwIfAborted();

    let mediaPart: Part;
    if (useFilesApi) {
      const uploaded = await ai.files.upload({
        file: file.path,
        config: { mimeType: file.mimeType },
      });
      const name = uploaded.name;
      if (!name || !uploaded.uri) {
        throw new Error(`[${label}] Gemini upload returned no file handle`);
      }
      // Images are ACTIVE immediately; video reports PROCESSING first.
      if (uploaded.state !== FileState.ACTIVE) {
        await waitForActive(ai, name, signal);
      }
      mediaPart = createPartFromUri(uploaded.uri, file.mimeType);
    } else {
      const data = (await readFile(file.path)).toString("base64");
      mediaPart = { inlineData: { mimeType: file.mimeType, data } };
    }

    const res = await ai.models.generateContent({
      model: config.geminiModel,
      contents: createUserContent([lead, mediaPart]),
      config: signal ? { abortSignal: signal } : {},
    });

    const text = res.text?.trim() ?? "";
    if (!text) {
      throw new Error(`[${label}] empty description from ${config.geminiModel}`);
    }
    const usage: Usage = {
      input: res.usageMetadata?.promptTokenCount ?? 0,
      output: res.usageMetadata?.candidatesTokenCount ?? 0,
    };
    return { text, usage, costUsd: costOf(usage) };
  };

  try {
    return await attempt();
  } catch (err) {
    if (signal?.aborted || (err as { name?: string })?.name === "AbortError") throw err;
    logger.info(
      `[${label}] retrying after error: ${err instanceof Error ? err.message : String(err)}`
    );
    return attempt();
  }
}
