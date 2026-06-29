import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import { config } from "./config.js";
import { logger } from "./logger.js";
import type { GenerateRequest } from "./schemas.js";
import type { Usage } from "./anthropic.js";
import { describeMedia, ConfigError } from "./gemini.js";

/**
 * Phase 0: turn every attachment into text BEFORE the rest of the pipeline runs.
 *
 * Documents with a real text layer (PDF/DOCX/CSV/XLSX/TXT/MD/JSON) are parsed
 * locally — no LLM call, so it's deterministic and free. Only images, video,
 * and scanned/text-less PDFs go to Gemini (the one model here that reads image
 * AND video). The extracted text is merged back into the matching input field,
 * so every downstream phase — including the text-only gpt-oss simulation — sees
 * the media as plain text without any per-phase change.
 */

/** Which input field an attachment belongs to. */
export type AttachmentField = "content" | "historicalData";

export interface Attachment {
  path: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
  field: AttachmentField;
}

/** Per-step cost/time meta, mirroring SimulateMeta/ReportMeta. */
export interface ExtractMeta {
  /** Gemini model used, or "local" when every file was parsed in code. */
  model: string;
  usage: Usage;
  costUsd: number;
  elapsedMs: number;
  fileCount: number;
  files: { name: string; type: string; method: "code" | "gemini" }[];
}

/**
 * One uploaded file, with the text we extracted/described from it and a pointer
 * to its persisted bytes in GridFS. Rendered back in the Input tab so the user
 * sees the original media plus what the model read out of it.
 */
export interface ExtractedAttachment {
  /** GridFS file id; filled in by index.ts after upload (null if it failed). */
  fileId: string | null;
  name: string;
  type: string;
  sizeBytes: number;
  field: AttachmentField;
  method: "code" | "gemini";
  /** The extracted (parsed) or vision-described text for this file. */
  text: string;
}

export interface ExtractPayload {
  meta: ExtractMeta;
  attachments: ExtractedAttachment[];
}

const FIELD_LABELS: Record<AttachmentField, string> = {
  content: "Content / Product / Ad / Announcement",
  historicalData: "Historical data",
};

const ZERO_USAGE: Usage = { input: 0, output: 0 };

/** A PDF whose extracted text is shorter than this is treated as scanned/visual. */
const PDF_MIN_TEXT_CHARS = 24;

interface ExtractedFile {
  text: string;
  method: "code" | "gemini";
  usage: Usage;
  costUsd: number;
}

function isDocx(file: Attachment): boolean {
  return (
    file.mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    extname(file.originalName).toLowerCase() === ".docx"
  );
}

function isSpreadsheet(file: Attachment): boolean {
  const ext = extname(file.originalName).toLowerCase();
  return (
    file.mimeType.includes("spreadsheetml") ||
    file.mimeType === "application/vnd.ms-excel" ||
    ext === ".xlsx" ||
    ext === ".xls"
  );
}

function isPlainText(file: Attachment): boolean {
  const ext = extname(file.originalName).toLowerCase();
  return (
    file.mimeType.startsWith("text/") ||
    file.mimeType === "application/json" ||
    [".txt", ".md", ".csv", ".json", ".tsv", ".log"].includes(ext)
  );
}

// pdf-parse injects "-- N of M --" page-separator lines; strip them so they
// don't pollute the LLM input or defeat the scanned-PDF emptiness check.
const PDF_PAGE_MARKER = /^\s*--\s*\d+\s*of\s*\d+\s*--\s*$/gm;

async function extractPdfText(path: string): Promise<string> {
  const data = await readFile(path);
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const res = await parser.getText();
    return (res.text ?? "").replace(PDF_PAGE_MARKER, "").trim();
  } finally {
    await parser.destroy();
  }
}

async function spreadsheetToText(path: string): Promise<string> {
  // The ESM build of SheetJS omits the fs-based readFile helper, so read the
  // bytes ourselves and parse the buffer.
  const buf = await readFile(path);
  const wb = XLSX.read(buf);
  return wb.SheetNames.map((name) => {
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
    return `## Sheet: ${name}\n${csv}`;
  })
    .join("\n\n")
    .trim();
}

/**
 * Route a single attachment to the right extractor. Documents go through local
 * libraries; image/video (and scanned PDFs) go to Gemini.
 */
async function extractOne(
  file: Attachment,
  label: string,
  signal?: AbortSignal
): Promise<ExtractedFile> {
  const fieldLabel = FIELD_LABELS[file.field];

  // Image / video — only a vision model can read these.
  if (file.mimeType.startsWith("image/") || file.mimeType.startsWith("video/")) {
    const r = await describeMedia(file, fieldLabel, label, signal);
    return { text: r.text, method: "gemini", usage: r.usage, costUsd: r.costUsd };
  }

  // Plain-text-ish files — read directly.
  if (isPlainText(file)) {
    const text = (await readFile(file.path, "utf8")).trim();
    return { text, method: "code", usage: ZERO_USAGE, costUsd: 0 };
  }

  // DOCX — Word document.
  if (isDocx(file)) {
    const { value } = await mammoth.extractRawText({ path: file.path });
    return { text: value.trim(), method: "code", usage: ZERO_USAGE, costUsd: 0 };
  }

  // Spreadsheet — flatten every sheet to CSV.
  if (isSpreadsheet(file)) {
    return {
      text: await spreadsheetToText(file.path),
      method: "code",
      usage: ZERO_USAGE,
      costUsd: 0,
    };
  }

  // PDF — try the text layer first; fall back to Gemini for scanned/visual PDFs.
  if (file.mimeType === "application/pdf" || extname(file.originalName).toLowerCase() === ".pdf") {
    const text = await extractPdfText(file.path);
    if (text.length >= PDF_MIN_TEXT_CHARS) {
      return { text, method: "code", usage: ZERO_USAGE, costUsd: 0 };
    }
    // Empty/near-empty: likely a scanned or image-only PDF — let Gemini read it.
    const r = await describeMedia(file, fieldLabel, label, signal);
    return { text: r.text, method: "gemini", usage: r.usage, costUsd: r.costUsd };
  }

  // Unknown type: best-effort read as UTF-8 text.
  const text = (await readFile(file.path, "utf8")).trim();
  return { text, method: "code", usage: ZERO_USAGE, costUsd: 0 };
}

/** Run async tasks with a bounded number in flight, preserving input order. */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output };
}

/**
 * Extract every attachment to text and merge it into the matching field.
 * Returns the enriched request plus per-step cost/time meta (logged live).
 */
export async function runExtraction(
  req: GenerateRequest,
  attachments: Attachment[],
  signal?: AbortSignal,
  onLog?: (line: string) => void
): Promise<{
  req: GenerateRequest;
  meta: ExtractMeta;
  attachments: ExtractedAttachment[];
}> {
  const startedAt = Date.now();
  const log = (msg: string) => {
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
    const line = `[extract +${secs}s] ${msg}`;
    logger.info(line);
    onLog?.(line);
  };

  log(`phase 0: extracting ${attachments.length} attachment(s)…`);

  const extracted = await mapPool(
    attachments,
    Math.max(1, config.extractConcurrency),
    async (file, i) => {
      signal?.throwIfAborted();
      const label = `extract ${i + 1}/${attachments.length} ${file.originalName}`;
      try {
        const r = await extractOne(file, label, signal);
        log(
          `${file.originalName} (${file.mimeType}) → ${r.method}, ${r.text.length} chars` +
            (r.method === "gemini" ? `, $${r.costUsd.toFixed(4)}` : "")
        );
        return { file, ...r };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log(`failed to extract ${file.originalName}: ${message}`);
        // Config/infrastructure failures (e.g. a missing Gemini key) and aborts
        // are not attachment-specific and can't be fixed by re-reading the file.
        // Let them fail the job instead of fabricating user source material.
        if (
          err instanceof ConfigError ||
          signal?.aborted ||
          (err as { name?: string })?.name === "AbortError"
        ) {
          throw err;
        }
        return {
          file,
          text: `[Attachment "${file.originalName}" could not be read: ${message}]`,
          method: "code" as const,
          usage: ZERO_USAGE,
          costUsd: 0,
        };
      }
    }
  );

  // Merge extracted text into the matching field, clearly labeled.
  const additions: Record<AttachmentField, string[]> = {
    content: [],
    historicalData: [],
  };
  let usage: Usage = { ...ZERO_USAGE };
  let costUsd = 0;
  let usedGemini = false;

  for (const e of extracted) {
    const kind = e.method === "gemini" ? "described by vision model" : "extracted";
    additions[e.file.field].push(
      `\n\n[Attached file — "${e.file.originalName}" (${e.file.mimeType}), ${kind}:]\n${e.text}`
    );
    usage = addUsage(usage, e.usage);
    costUsd += e.costUsd;
    if (e.method === "gemini") usedGemini = true;
  }

  const enriched: GenerateRequest = {
    ...req,
    content: req.content + additions.content.join(""),
    historicalData: (req.historicalData ?? "") + additions.historicalData.join(""),
  };

  const meta: ExtractMeta = {
    model: usedGemini ? config.geminiModel : "local",
    usage,
    costUsd: Number(costUsd.toFixed(4)),
    elapsedMs: Date.now() - startedAt,
    fileCount: attachments.length,
    files: extracted.map((e) => ({
      name: e.file.originalName,
      type: e.file.mimeType,
      method: e.method,
    })),
  };

  const geminiCount = meta.files.filter((f) => f.method === "gemini").length;
  log(
    `extraction complete: ${meta.fileCount} file(s) (${geminiCount} via Gemini) in ` +
      `${(meta.elapsedMs / 1000).toFixed(1)}s, $${meta.costUsd}`
  );

  // Per-file descriptors for the Input tab. fileId is filled in by the caller
  // after it streams each file's bytes into GridFS.
  const attachmentsOut: ExtractedAttachment[] = extracted.map((e) => ({
    fileId: null,
    name: e.file.originalName,
    type: e.file.mimeType,
    sizeBytes: e.file.sizeBytes,
    field: e.file.field,
    method: e.method,
    text: e.text,
  }));

  return { req: enriched, meta, attachments: attachmentsOut };
}
