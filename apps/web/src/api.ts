import type {
  GenerateRequest,
  GenerateResponse,
  RunListItem,
  SavedRun,
} from "./types";

async function parseError(res: Response): Promise<string> {
  let message = `Request failed (${res.status})`;
  try {
    const body = await res.json();
    message = body.message || body.error || message;
  } catch {
    /* ignore parse errors */
  }
  return message;
}

export async function postGenerate(
  payload: GenerateRequest
): Promise<GenerateResponse> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) throw new Error(await parseError(res));

  return (await res.json()) as GenerateResponse;
}

/** History: recent runs (id + createdAt + summary). */
export async function listRuns(): Promise<RunListItem[]> {
  const res = await fetch("/api/runs");
  if (!res.ok) throw new Error(await parseError(res));
  const body = (await res.json()) as { runs: RunListItem[] };
  return body.runs;
}

/** History: fetch one full saved run by id. */
export async function getRun(id: string): Promise<SavedRun> {
  const res = await fetch(`/api/runs/${id}`);
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as SavedRun;
}
