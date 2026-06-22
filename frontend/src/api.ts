import type { GenerateRequest, GenerateResponse } from "./types";

export async function postGenerate(
  payload: GenerateRequest
): Promise<GenerateResponse> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      message = body.message || body.error || message;
    } catch {
      /* ignore parse errors */
    }
    throw new Error(message);
  }

  return (await res.json()) as GenerateResponse;
}
