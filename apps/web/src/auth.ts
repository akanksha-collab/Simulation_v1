const STORAGE_KEY = "simulation_auth_token";

export function getAuthToken(): string | null {
  return sessionStorage.getItem(STORAGE_KEY);
}

export function setAuthToken(token: string): void {
  sessionStorage.setItem(STORAGE_KEY, token);
}

export function clearAuthToken(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export async function getAuthStatus(): Promise<{ required: boolean }> {
  const res = await fetch("/api/auth/status");
  if (!res.ok) throw new Error("Could not check authentication status");
  return (await res.json()) as { required: boolean };
}

export async function login(password: string): Promise<void> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });

  if (!res.ok) {
    let message = "Login failed";
    try {
      const body = await res.json();
      message = body.error || message;
    } catch {
      /* ignore parse errors */
    }
    throw new Error(message);
  }

  const body = (await res.json()) as { token: string };
  setAuthToken(body.token);
}
