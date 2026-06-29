import { useEffect, useRef, useState } from "react";
import { startGenerate, streamGenerate, getRun, cancelGenerate ,setUnauthorizedHandler} from "./api";
import { getAuthStatus, getAuthToken } from "./auth";
import type { GenerateRequest, GenerateFiles, GenerateResponse } from "./types";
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
  // Distinct from `loading`: opening a saved run shows a lightweight indicator,
  // not the time-based generation pipeline progress.
  const [opening, setOpening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GenerateResponse | null>(null);
  const [request, setRequest] = useState<GenerateRequest | null>(null);
  // Live server progress logs for the in-flight run (shown behind the ⓘ button).
  const [logs, setLogs] = useState<string[]>([]);
  // Whether the in-flight run has file attachments (adds the extraction phase).
  const [hasAttachments, setHasAttachments] = useState(false);
  // Bumped after each save so the sidebar History list refetches.
  const [historyKey, setHistoryKey] = useState(0);
  // The in-flight run: its job id and an AbortController to stop awaiting it.
  // `id` is null while the initial POST (upload) is still in flight — the server
  // hasn't assigned a job id yet, but the controller can already abort it.
  const jobRef = useRef<{ id: string | null; controller: AbortController } | null>(
    null
  );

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

  async function handleSubmit(payload: GenerateRequest, files: GenerateFiles) {
    setLoading(true);
    setError(null);
    setData(null);
    setRequest(payload);
    setLogs([]);
    const hasFiles = files.content.length > 0 || files.historicalData.length > 0;
    setHasAttachments(hasFiles);
    const controller = new AbortController();
    // Register the controller before awaiting so Stop can abort the upload POST,
    // not just the SSE stream that follows it.
    jobRef.current = { id: null, controller };
    try {
      const jobId = await startGenerate(payload, files, controller.signal);
      // The user may have stopped/reset (or opened a saved run) during upload;
      // if this controller is no longer the active one, abandon this run.
      if (jobRef.current?.controller !== controller) return;
      jobRef.current = { id: jobId, controller };
      const res = await streamGenerate(jobId, controller.signal, (line) =>
        setLogs((prev) => [...prev, line])
      );
      // Ignore a late result if this job is no longer the active one (the user
      // opened a saved run or reset while it was still streaming).
      if (jobRef.current?.controller !== controller) return;
      setData(res);
      setHistoryKey((k) => k + 1);
    } catch (err) {
      // A user-initiated stop aborts the stream; handleStop owns the UI reset.
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (jobRef.current?.controller === controller) jobRef.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  async function handleStop() {
    const job = jobRef.current;
    if (!job) return;
    setStopping(true);
    // Stop awaiting the stream, then tell the server to discard the run so none
    // of its data is persisted.
    job.controller.abort();
    // No server-side job id yet (still uploading) means there's nothing for the
    // server to cancel — aborting the POST above is enough.
    if (job.id) {
      try {
        await cancelGenerate(job.id);
      } catch {
        /* best-effort: the job may have already finished */
      }
    }
    jobRef.current = null;
    setStopping(false);
    reset();
  }

  async function openRun(id: string) {
    // Abandon any in-flight run so its late stream can't overwrite this one.
    jobRef.current?.controller.abort();
    jobRef.current = null;
    // A saved run is already finished — show a light indicator while it loads,
    // not the generation pipeline progress.
    setLoading(false);
    setOpening(true);
    setError(null);
    setData(null);
    // Clear any logs from a prior in-session run; the saved run's own logs (if
    // any) are restored below once it loads.
    setLogs([]);
    try {
      const run = await getRun(id);
      // A saved run already matches the GenerateResponse shape the views render.
      setData(run);
      setRequest(run.request);
      setLogs(run.logs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  }

  function reset() {
    // Abandon any in-flight run so its late stream can't overwrite the reset.
    jobRef.current?.controller.abort();
    jobRef.current = null;
    setData(null);
    setRequest(null);
    setError(null);
    setLogs([]);
    setLoading(false);
    setOpening(false);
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
          {loading && (
            <Loading
              onStop={handleStop}
              stopping={stopping}
              logs={logs}
              hasAttachments={hasAttachments}
            />
          )}
          {opening && (
            <section className="card opening-card" aria-live="polite" aria-busy="true">
              <span className="spinner" aria-hidden="true" />
              <span>Loading saved run&hellip;</span>
            </section>
          )}
          {!loading && !opening && data && (
            <ResultView data={data} request={request} onReset={reset} logs={logs} />
          )}
          {!loading && !opening && !data && (
            <InputForm onSubmit={handleSubmit} error={error} />
          )}
        </main>
      </div>
    </>
  );
}
