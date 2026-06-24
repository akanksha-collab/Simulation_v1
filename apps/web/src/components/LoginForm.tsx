import { useState } from "react";
import { login } from "../auth";

interface Props {
  onSuccess: () => void;
}

export function LoginForm({ onSuccess }: Props) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim()) return;

    setLoading(true);
    setError(null);
    try {
      await login(password);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="card form login-form" onSubmit={submit}>
        <div className="login-header">
          <span className="brand-mark" aria-hidden="true">
            s
          </span>
          <h1 className="login-title">Simulation</h1>
          <p className="login-subtitle">Enter the password to continue.</p>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        <label className="field">
          <span className="field-label">Password</span>
          <input
            type="password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
            disabled={loading}
          />
        </label>

        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || !password.trim()}
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </div>
      </form>
    </div>
  );
}
