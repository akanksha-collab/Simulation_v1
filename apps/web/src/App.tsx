import { useEffect, useState } from "react";
import { postGenerate, getRun, setUnauthorizedHandler } from "./api";
import { getAuthStatus, getAuthToken } from "./auth";
import type { GenerateRequest, GenerateResponse } from "./types";
import { InputForm } from "./components/InputForm";
import { ResultView } from "./components/ResultView";
import { HistoryList } from "./components/HistoryList";
import { Loading } from "./components/Loading";
import { LoginForm } from "./components/LoginForm";

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GenerateResponse | null>(null);
  const [request, setRequest] = useState<GenerateRequest | null>(null);
  // Bumped after each save so the sidebar History list refetches.
  const [historyKey, setHistoryKey] = useState(0);

  useEffect(() => {
    getAuthStatus()
      .then(({ required }) => {
        setAuthRequired(required);
        setAuthenticated(!required || !!getAuthToken());
      })
      .catch(() => {
        setAuthRequired(false);
        setAuthenticated(true);
      })
      .finally(() => setAuthReady(true));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuthenticated(false));
    return () => setUnauthorizedHandler(null);
  }, []);

  async function handleSubmit(payload: GenerateRequest) {
    setLoading(true);
    setError(null);
    setData(null);
    setRequest(payload);
    try {
      const res = await postGenerate(payload);
      setData(res);
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function openRun(id: string) {
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const run = await getRun(id);
      // A saved run already matches the GenerateResponse shape the views render.
      setData(run);
      setRequest(run.request);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setData(null);
    setRequest(null);
    setError(null);
  }

  if (!authReady) {
    return null;
  }

  if (authRequired && !authenticated) {
    return <LoginForm onSuccess={() => setAuthenticated(true)} />;
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button className="brand brand-btn" onClick={reset}>
            <span className="brand-mark" aria-hidden="true">
              s
            </span>
            <span className="brand-name">Simulation</span>
          </button>
          <span className="topbar-tag">Audience research &amp; simulation</span>
          <span className="topbar-spacer" />
        </div>
      </header>

      <div className="shell">
        <aside className="sidebar">
          <HistoryList onOpen={openRun} refreshKey={historyKey} />
        </aside>

        <main className="app">
          {loading && <Loading />}
          {!loading && data && (
            <ResultView data={data} request={request} onReset={reset} />
          )}
          {!loading && !data && (
            <InputForm onSubmit={handleSubmit} error={error} />
          )}
        </main>
      </div>
    </>
  );
}
