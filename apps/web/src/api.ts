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

/**
 * Kick off a generation run. The server starts the 6–15 minute pipeline in the
 * background and returns a job id immediately — stream the result with
 * `streamGenerate(jobId)`.
 */
export async function startGenerate(payload: GenerateRequest): Promise<string> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) throw new Error(await parseError(res));

  const body = (await res.json()) as { jobId: string };
  return body.jobId;
}

/**
 * Subscribe to a running job over SSE and resolve with its final result. The
 * stream heartbeats under the proxy idle limit, so no request is ever held open
 * long enough to 504, and the browser does no polling. A transient transport
 * drop triggers EventSource's built-in reconnect; we only reject on an explicit
 * server `error` event.
 */
export function streamGenerate(
  jobId: string,
  signal?: AbortSignal
): Promise<GenerateResponse> {
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/generate/${jobId}/events`);

    function onAbort() {
      source.close();
      reject(new DOMException("Generation stopped by user.", "AbortError"));
    }

    // Let the caller stop awaiting the result (e.g. the user hit Stop).
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }

    source.addEventListener("done", (e) => {
      signal?.removeEventListener("abort", onAbort);
      source.close();
      try {
        resolve(JSON.parse((e as MessageEvent).data) as GenerateResponse);
      } catch {
        reject(new Error("Received a malformed result from the server."));
      }
    });

    source.addEventListener("error", (e) => {
      // A server-sent `error` event carries data; a transport-level error does
      // not (EventSource will auto-reconnect on those, so we leave it open).
      const data = (e as MessageEvent).data;
      if (!data) return;
      signal?.removeEventListener("abort", onAbort);
      source.close();
      try {
        reject(new Error((JSON.parse(data) as { message: string }).message));
      } catch {
        reject(new Error("Generation failed."));
      }
    });
  });
}

/**
 * Stop a running job. The server discards the in-flight result so nothing for
 * this run is ever written to the database.
 */
export async function cancelGenerate(jobId: string): Promise<void> {
  const res = await fetch(`/api/generate/${jobId}/cancel`, { method: "POST" });
  // A 404 just means the job already finished or expired — nothing to stop.
  if (!res.ok && res.status !== 404) throw new Error(await parseError(res));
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

/** History: delete a saved run by id. */
export async function deleteRun(id: string): Promise<void> {
  const res = await fetch(`/api/runs/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await parseError(res));
}
