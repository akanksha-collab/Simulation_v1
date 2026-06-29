import { useEffect, useRef, useState } from "react";

/**
 * Phased progress for the single (non-streaming) /api/generate call.
 *
 * The backend runs research → personas → simulation → report in one request and
 * returns everything at once, so these phases are an honest *estimate* driven by
 * elapsed time, not server events. `until` values are cumulative seconds, tuned to
 * a typical ~8 min run (research ~3min, personas ~3.5min, sim ~40s, report ~70s).
 */
// Prepended only when the run has file attachments (Phase 0). Extraction time
// is small relative to the rest, so the downstream `until` marks still hold.
const EXTRACTION_PHASE = {
  label: "Extracting attachments",
  until: 25,
  sub: "Reading images, video & documents into text",
} as const;

const BASE_PHASES = [
  {
    label: "Researching the audience",
    until: 180,
    sub: "Live web search for similar cases & reactions",
  },
  {
    label: "Generating 50 personas",
    until: 390,
    sub: "Research-grounded, across archetypes",
  },
  {
    label: "Simulating reactions",
    until: 430,
    sub: "Each persona responds to your content",
  },
  {
    label: "Building the report",
    until: 510,
    sub: "Scoring goal achievement & key findings",
  },
] as const;

interface Props {
  /** Stop the run, discard its data, and return to the input form. */
  onStop?: () => void;
  /** True while the stop request is in flight (disables the button). */
  stopping?: boolean;
  /** Live server progress lines, streamed over SSE. */
  logs?: string[];
  /** True when the run has file attachments — adds the extraction phase. */
  hasAttachments?: boolean;
}

export function Loading({ onStop, stopping, logs = [], hasAttachments = false }: Props) {
  const PHASES = hasAttachments ? [EXTRACTION_PHASE, ...BASE_PHASES] : BASE_PHASES;
  const EST_TOTAL = PHASES[PHASES.length - 1].until;
  const [elapsed, setElapsed] = useState(0);
  const [showLogs, setShowLogs] = useState(false);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => {
      setElapsed((performance.now() - start) / 1000);
    }, 250);
    return () => clearInterval(id);
  }, []);

  // Keep the newest line in view as logs stream in (only while the panel is open).
  useEffect(() => {
    if (showLogs) logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logs, showLogs]);

  // Index of the phase currently in progress (clamped to the last one).
  const activeIndex = Math.min(
    PHASES.findIndex((p) => elapsed < p.until),
    PHASES.length - 1,
  );
  const current = activeIndex === -1 ? PHASES.length - 1 : activeIndex;

  // Asymptotic bar that approaches — but never reaches — 100% until results land.
  const pct = Math.min(95, (elapsed / EST_TOTAL) * 100);

  // m:ss for multi-minute runs (e.g. "1:59"), bare seconds under a minute.
  const secs = Math.floor(elapsed);
  const timer =
    secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  return (
    <section className="card loading-card" aria-live="polite" aria-busy="true">
      <div className="loading-head">
        <h2>{PHASES[current].label}&hellip;</h2>
        <span className="loading-timer">{timer}</span>
        <button
          type="button"
          className={`log-toggle${showLogs ? " is-active" : ""}`}
          onClick={() => setShowLogs((s) => !s)}
          aria-expanded={showLogs}
          aria-label={showLogs ? "Hide live logs" : "Show live logs"}
          title="Show live server logs"
        >
          ⓘ
          {logs.length > 0 && <span className="log-toggle-count">{logs.length}</span>}
        </button>
      </div>

      {showLogs && (
        <div className="log-panel" role="log" aria-live="polite">
          {logs.length === 0 ? (
            <p className="log-empty">Waiting for the first server log&hellip;</p>
          ) : (
            logs.map((line, i) => (
              <div key={i} className="log-line">
                {line}
              </div>
            ))
          )}
          <div ref={logEndRef} />
        </div>
      )}
      <p className="loading-sub">{PHASES[current].sub}</p>

      <div className="progress-track">
        <div className="progress-bar" style={{ width: `${pct}%` }} />
      </div>

      <ol className="phase-list">
        {PHASES.map((p, i) => {
          const state =
            i < current ? "done" : i === current ? "active" : "pending";
          return (
            <li key={p.label} className={`phase phase-${state}`}>
              <span className="phase-icon" aria-hidden="true">
                {state === "done" ? "✓" : i + 1}
              </span>
              <span className="phase-label">{p.label}</span>
              {state === "done" && <span className="phase-tail">done</span>}
            </li>
          );
        })}
      </ol>

      <p className="loading-foot">
        This usually takes 6&ndash;15 minutes. You can keep this tab open.
      </p>

      {onStop && (
        <div className="loading-actions">
          <button
            type="button"
            className="btn btn-danger"
            onClick={onStop}
            disabled={stopping}
          >
            {stopping ? "Stopping…" : "Stop"}
          </button>
        </div>
      )}
    </section>
  );
}
