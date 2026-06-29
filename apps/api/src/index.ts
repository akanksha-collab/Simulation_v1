// Must be first: registers the OpenTelemetry tracer before any spans are created.
import { flushTraces } from "./instrumentation.js";

import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { rm } from "node:fs/promises";
import express from "express";
import cors from "cors";
import multer from "multer";
import { pinoHttp } from "pino-http";
import { config } from "./config.js";
import { logger } from "./logger.js";
import {
  generateRequestSchema,
  loginRequestSchema,
  simulateRequestSchema,
  type GenerateRequest,
} from "./schemas.js";
import { isAuthEnabled, issueToken, requireAuth } from "./auth.js";
import { generatePersonas } from "./generate.js";
import {
  runExtraction,
  type Attachment,
  type AttachmentField,
  type ExtractPayload,
  type ExtractedAttachment,
} from "./extract.js";
import { simulate } from "./simulate.js";
import { generateReport } from "./report.js";
import { connectDb, getFilesBucket } from "./db.js";
import { ObjectId } from "mongodb";
import { saveRun, listRuns, getRun, deleteRun } from "./runs.js";
import {
  createJob,
  finishJob,
  failJob,
  subscribe,
  cancelJob,
  isJobCancelled,
  getJobSignal,
  getJobOutcome,
  publishLog,
  getJobLogs,
} from "./jobs.js";

const app = express();
app.use(cors());
app.use(pinoHttp({ logger }));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, model: config.model, langfuse: config.langfuse.enabled });
});


app.get("/api/auth/status", (_req, res) => {
  res.json({ required: isAuthEnabled() });
});

app.post("/api/auth/login", (req, res) => {
  if (!isAuthEnabled()) {
    return res.status(400).json({ error: "Password protection is not enabled" });
  }

  const parsed = loginRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request",
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  const token = issueToken(parsed.data.password);
  if (!token) {
    return res.status(401).json({ error: "Invalid password" });
  }

  res.json({ token });
});

app.use(requireAuth);

/* ------------------------------ File uploads ------------------------------ */
// /api/generate accepts optional file attachments (Phase 0 turns them into
// text). Files are streamed to a temp dir on disk — video can be large, so we
// avoid memory storage — and removed after the job finishes.
const UPLOAD_DIR = path.join(os.tmpdir(), "simulation-uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Accept images, video, PDFs, common docs/spreadsheets, and plain text.
function isAllowedUpload(mime: string): boolean {
  if (mime.startsWith("image/") || mime.startsWith("video/")) return true;
  if (mime.startsWith("text/")) return true;
  return [
    "application/pdf",
    "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
    "application/vnd.ms-excel", // .xls
    // .doc (application/msword) is intentionally omitted: there's no real binary
    // .doc extractor in extract.ts, so it would fall back to a garbage UTF-8
    // read. Add a conversion path there before re-allowing it.
  ].includes(mime);
}

const upload = multer({
  dest: UPLOAD_DIR,
  limits: {
    fileSize: config.mediaMaxFileMb * 1024 * 1024,
    files: config.mediaMaxFiles * 2, // across both fields
  },
  fileFilter: (_req, file, cb) => {
    if (isAllowedUpload(file.mimetype)) cb(null, true);
    else cb(new Error(`Unsupported file type: ${file.mimetype} (${file.originalname})`));
  },
});

// "+" attach lives on the Content and Historical-data fields only.
const uploadFields = upload.fields([
  { name: "contentFiles", maxCount: config.mediaMaxFiles },
  { name: "historicalFiles", maxCount: config.mediaMaxFiles },
]);

/** Run the multer middleware as a promise so we can catch upload errors. */
function runUpload(req: express.Request, res: express.Response): Promise<void> {
  return new Promise((resolve, reject) => {
    uploadFields(req, res, (err: unknown) => (err ? reject(err) : resolve()));
  });
}

/** Map multer's per-field files to flat Attachment descriptors. */
function collectAttachments(req: express.Request): Attachment[] {
  const groups = req.files as
    | Record<string, Express.Multer.File[]>
    | undefined;
  if (!groups) return [];
  const out: Attachment[] = [];
  const add = (file: Express.Multer.File, field: AttachmentField) =>
    out.push({
      path: file.path,
      mimeType: file.mimetype,
      originalName: file.originalname,
      sizeBytes: file.size,
      field,
    });
  for (const f of groups.contentFiles ?? []) add(f, "content");
  for (const f of groups.historicalFiles ?? []) add(f, "historicalData");
  return out;
}

/**
 * Stream one attachment's bytes from its temp path into GridFS and resolve with
 * the new file id. Best-effort: a failure returns null so the run still
 * completes (the extracted text is shown without a media preview).
 */
async function persistAttachment(file: Attachment): Promise<string | null> {
  try {
    const bucket = await getFilesBucket();
    const fileId = await new Promise<ObjectId>((resolve, reject) => {
      const upload = bucket.openUploadStream(file.originalName, {
        metadata: { mimeType: file.mimeType, field: file.field },
      });
      fs.createReadStream(file.path)
        .on("error", reject)
        .pipe(upload)
        .on("error", reject)
        .on("finish", () => resolve(upload.id as ObjectId));
    });
    return fileId.toString();
  } catch (err) {
    logger.warn({ err }, `[server] failed to persist upload ${file.originalName} to GridFS`);
    return null;
  }
}

/** Best-effort removal of uploaded temp files. */
async function cleanupAttachments(attachments: Attachment[]): Promise<void> {
  await Promise.all(
    attachments.map((a) =>
      rm(a.path, { force: true }).catch((err) =>
        logger.warn({ err }, `[server] failed to remove temp upload ${a.path}`)
      )
    )
  );
}

app.post("/api/generate", async (req, res) => {
  let attachments: Attachment[] = [];
  try {
    await runUpload(req, res);
    attachments = collectAttachments(req);
  } catch (err) {
    // multer may have written some files to disk before the rejecting one —
    // clean up whatever it accepted so nothing leaks on a 400.
    await cleanupAttachments(collectAttachments(req));
    return res.status(400).json({
      error: "Invalid upload",
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const parsed = generateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    await cleanupAttachments(attachments);
    return res.status(400).json({
      error: "Invalid request",
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  // Content may come as typed text OR as an attached file (Phase 0 turns the
  // file into text) — require at least one of the two.
  const hasContentText = parsed.data.content.trim().length > 0;
  const hasContentFile = attachments.some((a) => a.field === "content");
  if (!hasContentText && !hasContentFile) {
    await cleanupAttachments(attachments);
    return res.status(400).json({
      error: "Invalid request",
      message: "Provide content text or attach a file to the Content field.",
    });
  }

  // Start the 6–15 minute pipeline in the BACKGROUND and return immediately. The
  // client streams the result over GET /api/generate/:id/events (SSE), so no
  // request is ever held open long enough for a proxy to 504 it.
  const jobId = createJob();
  logger.info(
    `[server] POST /api/generate received — job ${jobId} started ` +
      `(${attachments.length} attachment(s))`
  );
  res.status(202).json({ jobId });
  void runGenerateJob(jobId, parsed.data, attachments);
});

// Stream a job's outcome to the browser. Resolves with a `done` event carrying
// the full GenerateResponse, or an `error` event with a message.
app.get("/api/generate/:id/events", (req, res) => {
  if (!subscribe(req.params.id, res)) {
    res.status(404).json({ error: "Job not found" });
  }
});

// Stream an uploaded file's bytes from GridFS. Used by <video>/<img> tags in
// the Input tab, which can't set an Authorization header — requireAuth (applied
// globally above) also accepts the token as a ?token= query param for this.
app.get("/api/files/:id", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: "Invalid file id" });
  }
  const fileId = new ObjectId(req.params.id);
  try {
    const bucket = await getFilesBucket();
    const [doc] = await bucket.find({ _id: fileId }).limit(1).toArray();
    if (!doc) return res.status(404).json({ error: "File not found" });

    const mimeType = (doc.metadata as { mimeType?: string } | undefined)?.mimeType;
    if (mimeType) res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${doc.filename}"`);

    bucket
      .openDownloadStream(fileId)
      .on("error", (err) => {
        logger.warn({ err }, `[server] failed to stream file ${req.params.id}`);
        if (!res.headersSent) res.status(404).json({ error: "File not found" });
        else res.end();
      })
      .pipe(res);
  } catch (err) {
    logger.warn({ err }, `[server] error serving file ${req.params.id}`);
    if (!res.headersSent) res.status(500).json({ error: "Failed to serve file" });
  }
});

// Fallback outcome fetch for the SSE stream: if the terminal `done`/`error`
// frame is dropped in transit, the client polls this to recover the result. The
// finished job is retained in memory for a few minutes after completion.
app.get("/api/generate/:id/result", (req, res) => {
  const outcome = getJobOutcome(req.params.id);
  if (!outcome) return res.status(404).json({ error: "Job not found" });
  res.json(outcome);
});

// Stop a running job. The result is discarded and never persisted, so nothing
// for this run is left in the database (it is only saved on completion).
app.post("/api/generate/:id/cancel", (req, res) => {
  if (!cancelJob(req.params.id)) {
    return res.status(404).json({ error: "Job not found or already finished" });
  }
  logger.info(`[server] job ${req.params.id} cancelled by client`);
  res.json({ ok: true });
});

/** Runs the full pipeline for a job, then resolves it via the job registry. */
async function runGenerateJob(
  jobId: string,
  data: GenerateRequest,
  attachments: Attachment[] = []
): Promise<void> {
  const signal = getJobSignal(jobId);
  // Mirror terminal milestone logs to the job's SSE stream so the browser's
  // live log panel sees them alongside the per-stage [generate/simulate/report]
  // progress lines.
  const emit = (line: string) => {
    logger.info(line);
    publishLog(jobId, line);
  };
  try {
    // Phase 0: turn any attachments into text and merge into the input fields.
    // The enriched request flows through every downstream phase (including the
    // text-only gpt-oss simulation), so media is "seen" everywhere as text.
    let effective = data;
    let extraction: ExtractPayload | null = null;
    if (attachments.length > 0) {
      const ex = await runExtraction(data, attachments, signal, (l) =>
        publishLog(jobId, l)
      );
      effective = ex.req;
      // Persist each file's bytes to GridFS (aligned by index with the input
      // attachments) so the original media can be shown back in the report and
      // in History. Best-effort: a failed upload leaves fileId null.
      const persisted: ExtractedAttachment[] = await Promise.all(
        ex.attachments.map(async (att, i) => ({
          ...att,
          fileId: await persistAttachment(attachments[i]),
        }))
      );
      extraction = { meta: ex.meta, attachments: persisted };
    }

    const { result, meta } = await generatePersonas(effective, signal, (l) =>
      publishLog(jobId, l)
    );

    // Auto-start the persona simulation on the freshly generated personas.
    // Logs stream to the terminal under the [simulate +Xs] prefix. A simulation
    // failure does not fail the run — the (already paid-for) personas are still
    // returned, with the error surfaced under `simulationError`.
    emit(
      `[server] generation complete (${result.personas.length} personas) — auto-starting simulation`
    );
    let simulation: Awaited<ReturnType<typeof simulate>> | null = null;
    let simulationError: string | undefined;
    try {
      simulation = await simulate(
        {
          content: effective.content,
          personas: result.personas,
          questions: result.questionsToAskPersonas,
        },
        signal,
        (l) => publishLog(jobId, l)
      );
    } catch (err) {
      simulationError = err instanceof Error ? err.message : String(err);
      logger.error({ err }, "[simulate] auto-run failed");
    }

    // A stop during simulation: bail before spending a report call. simulate()
    // swallows per-persona aborts, so check the signal explicitly here.
    if (signal?.aborted) {
      logger.info(`[server] job ${jobId} cancelled during simulation — discarding`);
      return;
    }

    // Auto-run the report on the simulation reactions. Like simulation, a report
    // failure does not fail the run — personas and simulation are already paid
    // for, so they're still returned with the error under `reportError`.
    let report: Awaited<ReturnType<typeof generateReport>> | null = null;
    let reportError: string | undefined;
    if (simulation && simulation.result.responses.length > 0) {
      emit("[server] simulation complete — auto-starting report");
      try {
        report = await generateReport(
          {
            content: effective.content,
            userGoal: effective.userGoal,
            audienceQuestions: effective.audienceQuestions,
            historicalData: effective.historicalData,
            researchSummary: result.researchSummary,
            responses: simulation.result.responses,
          },
          signal,
          (l) => publishLog(jobId, l)
        );
      } catch (err) {
        reportError = err instanceof Error ? err.message : String(err);
        logger.error({ err }, "[report] auto-run failed");
      }
    }

    // If the client stopped the run, discard everything: don't persist it and
    // don't push a result. Nothing for this run is left in the database.
    if (isJobCancelled(jobId)) {
      logger.info(`[server] job ${jobId} was cancelled — discarding result, not saving`);
      return;
    }

    // Persist the full run (best-effort). A save failure must not fail the run —
    // the personas/simulation/report are already paid for and returned
    // regardless; we just won't have it in History.
    // Snapshot the progress logs (including the "saved" line we're about to emit)
    // so they persist with the run and the ⓘ panel works for History too.
    emit("[server] all stages complete — saving run");
    const logs = getJobLogs(jobId);

    let id: string | undefined;
    try {
      id = await saveRun({
        request: data,
        result,
        meta,
        extraction,
        simulation: simulation ?? null,
        simulationError,
        report: report ?? null,
        reportError,
        logs,
      });
      emit(`[server] run saved to MongoDB (id=${id})`);
    } catch (err) {
      logger.warn({ err }, "[server] failed to save run to MongoDB");
    }

    finishJob(jobId, {
      id,
      result,
      meta,
      extraction,
      simulation: simulation ?? null,
      simulationError,
      report: report ?? null,
      reportError,
      logs,
    });
  } catch (err) {
    // An abort is an expected user stop, not a failure. failJob no-ops on a
    // cancelled job, so the closed stream gets no spurious error event.
    if (signal?.aborted) {
      logger.info(`[server] job ${jobId} aborted by client stop`);
    } else {
      logger.error({ err }, "[generate] failed");
      failJob(jobId, err instanceof Error ? err.message : String(err));
    }
  } finally {
    await flushTraces();
    // Remove uploaded temp files regardless of how the job ended (success,
    // failure, or cancel).
    if (attachments.length > 0) await cleanupAttachments(attachments);
  }
}

app.post("/api/simulate", async (req, res) => {
  const parsed = simulateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request",
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  logger.info("[server] POST /api/simulate received");
  try {
    const { result, meta } = await simulate(parsed.data);
    res.json({ result, meta });
  } catch (err) {
    logger.error({ err }, "[simulate] failed");
    res.status(500).json({
      error: "Simulation failed",
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await flushTraces();
  }
});

// History: list recent runs (id + createdAt + summary only).
app.get("/api/runs", async (_req, res) => {
  try {
    const runs = await listRuns();
    res.json({ runs });
  } catch (err) {
    logger.error({ err }, "[runs] list failed");
    res.status(500).json({
      error: "Failed to list runs",
      message: err instanceof Error ? err.message : String(err),
    });
  }
});

// History: delete one run by id.
app.delete("/api/runs/:id", async (req, res) => {
  try {
    const deleted = await deleteRun(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Run not found" });
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[runs] delete failed");
    res.status(500).json({
      error: "Failed to delete run",
      message: err instanceof Error ? err.message : String(err),
    });
  }
});

// History: fetch one full run by id.
app.get("/api/runs/:id", async (req, res) => {
  try {
    const run = await getRun(req.params.id);
    if (!run) return res.status(404).json({ error: "Run not found" });
    res.json(run);
  } catch (err) {
    logger.error({ err }, "[runs] get failed");
    res.status(500).json({
      error: "Failed to fetch run",
      message: err instanceof Error ? err.message : String(err),
    });
  }
});

app.listen(config.port, () => {
  logger.info(`[server] listening on http://localhost:${config.port}`);
  logger.info(`[server] model=${config.model} personas=${config.personaCount}`);
  // Best-effort: warm the Mongo connection at startup so the first save is fast
  // and connection problems surface early. A failure here doesn't stop the server.
  connectDb().catch((err) =>
    logger.warn(
      { err },
      `[db] could not connect to MongoDB at ${config.mongoUri} — runs will not be saved until it is reachable`
    )
  );
});
