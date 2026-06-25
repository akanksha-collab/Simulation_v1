import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logger } from "./logger.js";

// Background-job registry for long /api/generate runs.
//
// A run takes 6–15 minutes — far longer than any reverse proxy will hold a
// single request open (nginx/ALB idle timeouts default to 60s, which is what
// produced the 504s). So the work runs in the BACKGROUND, decoupled from the
// HTTP request that started it, and the result is delivered over a separate
// Server-Sent Events stream. The stream sends a heartbeat every 20s — under the
// 60s idle limit — so no proxy ever times the connection out, and no polling.
//
// State is in-memory: fine for the single api container we deploy. The run is
// still persisted to MongoDB (History), so a lost stream is never lost data.

type JobStatus = "running" | "done" | "error" | "cancelled";

interface Job {
  id: string;
  status: JobStatus;
  /** The GenerateResponse payload, set when status === "done". */
  result?: unknown;
  /** Failure message, set when status === "error". */
  error?: string;
  /** Open SSE responses awaiting completion. */
  listeners: Set<Response>;
  /** Aborts the in-flight pipeline (LLM calls included) when the job is cancelled. */
  controller: AbortController;
  /** Recent progress log lines, replayed to a late/reconnecting stream. */
  logs: string[];
}

// Heartbeat cadence — comfortably under a 60s proxy idle timeout.
const HEARTBEAT_MS = 20_000;
// Cap the per-job log buffer so a long run can't grow memory without bound; a
// late-connecting stream still gets the most recent slice.
const MAX_LOGS = 500;
// Keep a finished job around this long so a late or reconnecting EventSource can
// still pick up the result, then drop it to free memory.
const RETAIN_AFTER_FINISH_MS = 5 * 60_000;

const jobs = new Map<string, Job>();

/** Register a new running job and return its id. */
export function createJob(): string {
  const id = randomUUID();
  jobs.set(id, {
    id,
    status: "running",
    listeners: new Set(),
    controller: new AbortController(),
    logs: [],
  });
  return id;
}

/**
 * Push a progress log line to a job: buffer it (capped) and stream it to every
 * open listener as a `log` SSE event. No-op for an unknown job. This is what
 * surfaces the terminal's [generate +Xs] progress in the browser, live.
 */
export function publishLog(id: string, line: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.logs.push(line);
  if (job.logs.length > MAX_LOGS) job.logs.shift();
  for (const res of job.listeners) sendEvent(res, "log", { line });
}

/**
 * The job's abort signal — thread it through the pipeline so a cancel tears down
 * the in-flight LLM calls. Undefined if the job is unknown.
 */
export function getJobSignal(id: string): AbortSignal | undefined {
  return jobs.get(id)?.controller.signal;
}

/** A copy of the progress lines logged so far, for persisting with the saved run. */
export function getJobLogs(id: string): string[] {
  return [...(jobs.get(id)?.logs ?? [])];
}

function sendEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function scheduleCleanup(id: string): void {
  setTimeout(() => jobs.delete(id), RETAIN_AFTER_FINISH_MS).unref();
}

/**
 * Cancel a running job: abort the in-flight pipeline (its LLM calls are torn
 * down via the job's AbortSignal), close any open streams, and flag it so the
 * result is never persisted. Returns false if the job is unknown or already
 * finished. `runGenerateJob` also checks `isJobCancelled` before saving as a
 * belt-and-suspenders guard against a stage that swallows the abort.
 */
export function cancelJob(id: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;
  if (job.status === "done" || job.status === "error") return false;
  job.status = "cancelled";
  // Tear down the in-flight pipeline (research/persona/sim/report LLM calls).
  job.controller.abort();
  for (const res of job.listeners) res.end();
  job.listeners.clear();
  scheduleCleanup(id);
  return true;
}

/** True if the job was cancelled by the client (used to skip persistence). */
export function isJobCancelled(id: string): boolean {
  return jobs.get(id)?.status === "cancelled";
}

/**
 * A job's current outcome, read straight from the registry. Used as a fallback
 * for the SSE stream: if the terminal `done`/`error` frame is dropped in transit,
 * the client fetches this to recover the result (the finished job is retained for
 * RETAIN_AFTER_FINISH_MS). Returns null for an unknown/expired job.
 */
export function getJobOutcome(
  id: string
): { status: JobStatus; result?: unknown; error?: string } | null {
  const job = jobs.get(id);
  if (!job) return null;
  return { status: job.status, result: job.result, error: job.error };
}

/** Mark a job done, push the result to any open streams, and end them. */
export function finishJob(id: string, result: unknown): void {
  const job = jobs.get(id);
  if (!job || job.status === "cancelled") return;
  job.status = "done";
  job.result = result;
  for (const res of job.listeners) {
    sendEvent(res, "done", result);
    res.end();
  }
  job.listeners.clear();
  scheduleCleanup(id);
}

/** Mark a job failed, push the error to any open streams, and end them. */
export function failJob(id: string, message: string): void {
  const job = jobs.get(id);
  if (!job || job.status === "cancelled") return;
  job.status = "error";
  job.error = message;
  for (const res of job.listeners) {
    sendEvent(res, "error", { message });
    res.end();
  }
  job.listeners.clear();
  scheduleCleanup(id);
}

/**
 * Attach an SSE stream to a job. Returns false (caller should 404) if the job
 * is unknown. If the job already finished, the result/error is replayed
 * immediately; otherwise the response stays open, heartbeating until the job
 * completes.
 */
export function subscribe(id: string, res: Response): boolean {
  const job = jobs.get(id);
  if (!job) return false;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  // Disable proxy buffering per-response (honored by nginx at every hop), so
  // heartbeats and the final event reach the browser without being held back.
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  if (job.status === "done") {
    sendEvent(res, "done", job.result);
    res.end();
    return true;
  }
  if (job.status === "error") {
    sendEvent(res, "error", { message: job.error });
    res.end();
    return true;
  }
  if (job.status === "cancelled") {
    // Cancelled is terminal too — a reconnecting stream must be ended here, not
    // left to fall through and heartbeat forever on a job that never completes.
    sendEvent(res, "error", { message: "Generation was cancelled." });
    res.end();
    return true;
  }

  // Still running: flush a first byte now, then keep the connection warm.
  res.write(": connected\n\n");
  // Replay progress logged so far so a late/reconnecting stream isn't blank.
  for (const line of job.logs) sendEvent(res, "log", { line });
  job.listeners.add(res);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);

  res.on("close", () => {
    clearInterval(heartbeat);
    job.listeners.delete(res);
    logger.debug(`[jobs] stream closed for job ${id}`);
  });

  return true;
}
