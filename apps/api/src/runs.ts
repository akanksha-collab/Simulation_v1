import { ObjectId, type OptionalId } from "mongodb";
import { getRunsCollection, getFilesBucket } from "./db.js";
import { logger } from "./logger.js";
import type { GenerateRequest, PersonaResult } from "./schemas.js";
import type { generatePersonas } from "./generate.js";
import type { simulate } from "./simulate.js";
import type { generateReport } from "./report.js";
import type { ExtractPayload } from "./extract.js";

type GenerateMeta = Awaited<ReturnType<typeof generatePersonas>>["meta"];
type SimulationPayload = Awaited<ReturnType<typeof simulate>>;
type ReportPayload = Awaited<ReturnType<typeof generateReport>>;

// Cheap denormalized fields rendered directly in the history list, so it never
// has to pull the full (large) run document just to show a row.
export interface RunSummary {
  headline: string | null;
  score: number | null;
  personaCount: number;
  contentPreview: string;
  goalPreview: string;
  totalCostUsd: number;
}

export interface RunDocument {
  _id?: ObjectId;
  createdAt: Date;
  request: GenerateRequest;
  result: PersonaResult;
  meta: GenerateMeta;
  /** Phase 0 media → text extraction (null when no files were attached). */
  extraction?: ExtractPayload | null;
  simulation: SimulationPayload | null;
  simulationError?: string;
  report: ReportPayload | null;
  reportError?: string;
  /** Server progress logs captured during the run (for the ⓘ panel in History). */
  logs?: string[];
  summary: RunSummary;
}

/** What the history list returns per row (id + createdAt + summary only). */
export interface RunListItem {
  id: string;
  createdAt: string;
  summary: RunSummary;
}

function preview(text: string | undefined, max = 120): string {
  if (!text) return "";
  const trimmed = text.trim();
  return trimmed.length > max ? trimmed.slice(0, max) + "…" : trimmed;
}

function totalCost(doc: {
  meta: GenerateMeta;
  extraction?: ExtractPayload | null;
  simulation: SimulationPayload | null;
  report: ReportPayload | null;
}): number {
  return (
    (doc.meta.costUsd ?? 0) +
    (doc.extraction?.meta.costUsd ?? 0) +
    (doc.simulation?.meta.costUsd ?? 0) +
    (doc.report?.meta.costUsd ?? 0)
  );
}

export function buildSummary(doc: Omit<RunDocument, "summary" | "createdAt">): RunSummary {
  return {
    headline: doc.report?.result.headline ?? null,
    score: doc.report?.result.goalAchievementScore ?? null,
    personaCount: doc.result.personas.length,
    contentPreview: preview(doc.request.content),
    goalPreview: preview(doc.request.userGoal),
    totalCostUsd: totalCost(doc),
  };
}

/** Insert a run; returns its string id. Throws on DB failure (caller decides). */
export async function saveRun(
  doc: Omit<RunDocument, "_id" | "createdAt" | "summary">
): Promise<string> {
  const collection = await getRunsCollection();
  const full: OptionalId<RunDocument> = {
    ...doc,
    createdAt: new Date(),
    summary: buildSummary(doc),
  };
  const res = await collection.insertOne(full);
  return res.insertedId.toString();
}

/** Recent runs, newest first, projected down to id + createdAt + summary. */
export async function listRuns(limit = 50): Promise<RunListItem[]> {
  const collection = await getRunsCollection();
  const docs = await collection
    .find({}, { projection: { summary: 1, createdAt: 1 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return docs.map((d) => ({
    id: d._id!.toString(),
    createdAt: (d.createdAt instanceof Date ? d.createdAt : new Date(d.createdAt)).toISOString(),
    summary: d.summary,
  }));
}

/** Delete a run by id. Returns true if a document was removed. */
export async function deleteRun(id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const collection = await getRunsCollection();

  // Remove any uploaded media this run owns so deleting it doesn't orphan blobs
  // in GridFS. Best-effort: a missing/failed delete must not block the run delete.
  const doc = await collection.findOne(
    { _id: new ObjectId(id) },
    { projection: { "extraction.attachments.fileId": 1 } }
  );
  const fileIds = (doc?.extraction?.attachments ?? [])
    .map((a) => a.fileId)
    .filter((f): f is string => !!f && ObjectId.isValid(f));
  if (fileIds.length > 0) {
    const bucket = await getFilesBucket();
    await Promise.all(
      fileIds.map((f) =>
        bucket
          .delete(new ObjectId(f))
          .catch((err) => logger.warn({ err }, `[runs] failed to delete GridFS file ${f}`))
      )
    );
  }

  const res = await collection.deleteOne({ _id: new ObjectId(id) });
  return res.deletedCount > 0;
}

/** A full run by id, or null if not found / malformed id. */
export async function getRun(id: string): Promise<(RunDocument & { id: string }) | null> {
  if (!ObjectId.isValid(id)) return null;
  const collection = await getRunsCollection();
  const doc = await collection.findOne({ _id: new ObjectId(id) });
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { ...rest, _id, id: _id!.toString() };
}
