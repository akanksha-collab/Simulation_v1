import type { GenerateResponse } from "./types";

/** Cost/time stats for a single pipeline stage. */
export interface StepStat {
  key: "extraction" | "generation" | "simulation" | "report";
  label: string;
  /** USD cost for the stage (0 when the stage did not run). */
  costUsd: number;
  /** Wall-clock time for the stage in ms (0 when the stage did not run). */
  elapsedMs: number;
  /** False when the stage did not run (failed or absent). */
  present: boolean;
}

export interface StepSummary {
  steps: StepStat[];
  totalCostUsd: number;
  totalElapsedMs: number;
}

/**
 * Single source of truth for per-step + overall cost/time, shared by the UI and
 * the PDF so the two never drift. The three stages run sequentially on the
 * backend, so summing elapsed time is a meaningful total.
 */
export function summarizeSteps(data: GenerateResponse): StepSummary {
  const steps: StepStat[] = [
    {
      key: "extraction",
      label: "Extraction (media → text)",
      costUsd: data.extraction?.meta.costUsd ?? 0,
      elapsedMs: data.extraction?.meta.elapsedMs ?? 0,
      // Only shown when files were actually attached.
      present: Boolean(data.extraction),
    },
    {
      key: "generation",
      label: "Generation (research + personas)",
      costUsd: data.meta.costUsd,
      elapsedMs: data.meta.elapsedMs,
      present: true,
    },
    {
      key: "simulation",
      label: "Simulation",
      costUsd: data.simulation?.meta.costUsd ?? 0,
      elapsedMs: data.simulation?.meta.elapsedMs ?? 0,
      present: Boolean(data.simulation),
    },
    {
      key: "report",
      label: "Report",
      costUsd: data.report?.meta.costUsd ?? 0,
      elapsedMs: data.report?.meta.elapsedMs ?? 0,
      present: Boolean(data.report),
    },
  ];

  let totalCostUsd = 0;
  let totalElapsedMs = 0;
  for (const s of steps) {
    if (!s.present) continue;
    totalCostUsd += s.costUsd;
    totalElapsedMs += s.elapsedMs;
  }

  return { steps, totalCostUsd, totalElapsedMs };
}

/** Format a USD amount, e.g. `~$0.1234`. */
export function fmtUsd(n: number): string {
  return `~$${n.toFixed(4)}`;
}

/** Format a duration in ms as whole seconds, e.g. `12s`. */
export function fmtSecs(ms: number): string {
  return `${(ms / 1000).toFixed(0)}s`;
}
