import { useEffect, useState } from "react";
import { listRuns, deleteRun } from "../api";
import type { RunListItem } from "../types";

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface Props {
  /** Open a saved run by id (loads its full result into the result view). */
  onOpen: (id: string) => void;
  /** Bump to force a refetch (e.g. after a new run is saved). */
  refreshKey?: number;
}

export function HistoryList({ onOpen, refreshKey }: Props) {
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Id currently being deleted, so we can disable just that row's button.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // A failed delete is non-fatal — surface it inline without hiding the list.
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete(id: string) {
    setDeletingId(id);
    setDeleteError(null);
    try {
      await deleteRun(id);
      setRuns((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listRuns()
      .then((r) => {
        if (!cancelled) setRuns(r);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (error) {
    return (
      <section className="history">
        <h2 className="history-title">Recent runs</h2>
        <p className="muted">Could not load past runs: {error}</p>
      </section>
    );
  }
  // Still loading the first response — show nothing rather than a flash of empty.
  if (!runs) return null;

  if (runs.length === 0) {
    return (
      <section className="history">
        <h2 className="history-title">Recent runs</h2>
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 8v4l3 3" />
              <circle cx="12" cy="12" r="9" />
            </svg>
          </div>
          <p>Your past runs will appear here once you generate research.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="history">
      <h2 className="history-title">Recent runs</h2>
      {deleteError && <p className="muted">Could not delete run: {deleteError}</p>}
      <ul className="history-list">
        {runs.map((run) => (
          <li key={run.id} className="history-row">
            <button className="history-item" onClick={() => onOpen(run.id)}>
              <div className="history-item-main">
                <span className="history-item-headline">
                  {run.summary.headline || run.summary.contentPreview || "Untitled run"}
                </span>
                {run.summary.goalPreview && (
                  <span className="history-item-goal">{run.summary.goalPreview}</span>
                )}
              </div>
              <div className="history-item-meta">
                {run.summary.score !== null && (
                  <span className="pill">Score {run.summary.score}</span>
                )}
                <span className="pill">{run.summary.personaCount} personas</span>
                <span className="history-item-date">{formatDate(run.createdAt)}</span>
              </div>
            </button>
            <button
              className="history-delete"
              title="Delete this run"
              aria-label="Delete this run"
              disabled={deletingId === run.id}
              onClick={() => handleDelete(run.id)}
            >
              {deletingId === run.id ? (
                "…"
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                </svg>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
