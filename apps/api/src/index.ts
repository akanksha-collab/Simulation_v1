// Must be first: registers the OpenTelemetry tracer before any spans are created.
import { flushTraces } from "./instrumentation.js";

import express from "express";
import cors from "cors";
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
import { simulate } from "./simulate.js";
import { generateReport } from "./report.js";
import { connectDb } from "./db.js";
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

app.post("/api/generate", async (req, res) => {

  const parsed = generateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request",
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  // Start the 6–15 minute pipeline in the BACKGROUND and return immediately. The
  // client streams the result over GET /api/generate/:id/events (SSE), so no
  // request is ever held open long enough for a proxy to 504 it.
  const jobId = createJob();
  logger.info(`[server] POST /api/generate received — job ${jobId} started`);
  res.status(202).json({ jobId });
  void runGenerateJob(jobId, parsed.data);
});

// Stream a job's outcome to the browser. Resolves with a `done` event carrying
// the full GenerateResponse, or an `error` event with a message.
app.get("/api/generate/:id/events", (req, res) => {
  if (!subscribe(req.params.id, res)) {
    res.status(404).json({ error: "Job not found" });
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
async function runGenerateJob(jobId: string, data: GenerateRequest): Promise<void> {
  const signal = getJobSignal(jobId);
  // Mirror terminal milestone logs to the job's SSE stream so the browser's
  // live log panel sees them alongside the per-stage [generate/simulate/report]
  // progress lines.
  const emit = (line: string) => {
    logger.info(line);
    publishLog(jobId, line);
  };
  try {
    const { result, meta } = await generatePersonas(data, signal, (l) =>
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
          content: data.content,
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
            content: data.content,
            userGoal: data.userGoal,
            audienceQuestions: data.audienceQuestions,
            historicalData: data.historicalData,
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
