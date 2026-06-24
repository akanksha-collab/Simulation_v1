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
} from "./schemas.js";
import { isAuthEnabled, issueToken, requireAuth } from "./auth.js";
import { generatePersonas } from "./generate.js";
import { simulate } from "./simulate.js";
import { generateReport } from "./report.js";
import { connectDb } from "./db.js";
import { saveRun, listRuns, getRun } from "./runs.js";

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

  logger.info("[server] POST /api/generate received");
  try {
    const { result, meta } = await generatePersonas(parsed.data);

    // Auto-start the persona simulation on the freshly generated personas.
    // Logs stream to the terminal under the [simulate +Xs] prefix. A simulation
    // failure does not fail the request — the (already paid-for) personas are
    // still returned, with the error surfaced under `simulationError`.
    logger.info(
      `[server] generation complete (${result.personas.length} personas) — auto-starting simulation`
    );
    let simulation: Awaited<ReturnType<typeof simulate>> | null = null;
    let simulationError: string | undefined;
    try {
      simulation = await simulate({
        content: parsed.data.content,
        personas: result.personas,
        questions: result.questionsToAskPersonas,
      });
    } catch (err) {
      simulationError = err instanceof Error ? err.message : String(err);
      logger.error({ err }, "[simulate] auto-run failed");
    }

    // Auto-run the report on the simulation reactions. Like simulation, a report
    // failure does not fail the request — personas and simulation are already
    // paid for, so they're still returned with the error under `reportError`.
    let report: Awaited<ReturnType<typeof generateReport>> | null = null;
    let reportError: string | undefined;
    if (simulation && simulation.result.responses.length > 0) {
      logger.info("[server] simulation complete — auto-starting report");
      try {
        report = await generateReport({
          content: parsed.data.content,
          userGoal: parsed.data.userGoal,
          audienceQuestions: parsed.data.audienceQuestions,
          historicalData: parsed.data.historicalData,
          researchSummary: result.researchSummary,
          responses: simulation.result.responses,
        });
      } catch (err) {
        reportError = err instanceof Error ? err.message : String(err);
        logger.error({ err }, "[report] auto-run failed");
      }
    }

    // Persist the full run (best-effort). A save failure must not fail the
    // request — the personas/simulation/report are already paid for and
    // returned regardless; we just won't have it in History.
    let id: string | undefined;
    try {
      id = await saveRun({
        request: parsed.data,
        result,
        meta,
        simulation: simulation ?? null,
        simulationError,
        report: report ?? null,
        reportError,
      });
      logger.info(`[server] run saved to MongoDB (id=${id})`);
    } catch (err) {
      logger.warn({ err }, "[server] failed to save run to MongoDB");
    }

    res.json({
      id,
      result,
      meta,
      simulation: simulation ?? null,
      simulationError,
      report: report ?? null,
      reportError,
    });
  } catch (err) {
    logger.error({ err }, "[generate] failed");
    res.status(500).json({
      error: "Generation failed",
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await flushTraces();
  }
});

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
