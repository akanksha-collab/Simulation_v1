import { useEffect, useState } from "react";
import { listRuns } from "../api";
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
      <ul className="history-list">
        {runs.map((run) => (
          <li key={run.id}>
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
          </li>
        ))}
      </ul>
    </section>
  );
}
