import type {
  GenerateRequest,
  GenerateResponse,
  RunListItem,
  SavedRun,
} from "./types";
import { clearAuthToken, getAuthToken } from "./auth";

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

function authHeaders(extra?: HeadersInit): HeadersInit {
  const headers = new Headers(extra);
  const token = getAuthToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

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

async function apiFetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, {
    ...init,
    headers: authHeaders(init?.headers),
  });

  if (res.status === 401 && getAuthToken()) {
    clearAuthToken();
    onUnauthorized?.();
  }

  return res;
}

export async function postGenerate(
  payload: GenerateRequest
): Promise<GenerateResponse> {
  const res = await apiFetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) throw new Error(await parseError(res));

  return (await res.json()) as GenerateResponse;
}

/** History: recent runs (id + createdAt + summary). */
export async function listRuns(): Promise<RunListItem[]> {
  const res = await apiFetch("/api/runs");
  if (!res.ok) throw new Error(await parseError(res));
  const body = (await res.json()) as { runs: RunListItem[] };
  return body.runs;
}

/** History: fetch one full saved run by id. */
export async function getRun(id: string): Promise<SavedRun> {
  const res = await apiFetch(`/api/runs/${id}`);
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as SavedRun;
}
