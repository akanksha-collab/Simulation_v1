import type { ReportPayload, SentimentBreakdown } from "../types";

/** Color band for the headline goal-achievement score. */
function scoreBand(score: number): "high" | "mid" | "low" {
  if (score >= 70) return "high";
  if (score >= 40) return "mid";
  return "low";
}

/** Coarse bucket for an improvement priority. */
function priorityClass(priority: string): "high" | "medium" | "low" {
  const p = priority.toLowerCase();
  if (p === "high") return "high";
  if (p === "low") return "low";
  return "medium";
}

/** Circular progress gauge for the goal-achievement score. */
function ScoreGauge({ score, band }: { score: number; band: "high" | "mid" | "low" }) {
  const r = 58;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div
      className={`score-gauge score-gauge-${band}`}
      role="img"
      aria-label={`Goal achievement score ${score} out of 100`}
    >
      <svg width="132" height="132" viewBox="0 0 132 132">
        <circle className="gauge-bg" cx="66" cy="66" r={r} fill="none" strokeWidth="11" />
        <circle
          className="gauge-fg"
          cx="66"
          cy="66"
          r={r}
          fill="none"
          strokeWidth="11"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
        />
      </svg>
      <div className="gauge-inner">
        <span className="gauge-num">{score}</span>
        <span className="gauge-max">/100</span>
        <span className="gauge-label">Goal score</span>
      </div>
    </div>
  );
}

/** Stacked horizontal bar of the sentiment distribution. */
function SentimentBar({ b }: { b: SentimentBreakdown }) {
  const segments: { key: string; pct: number; label: string }[] = [
    { key: "positive", pct: b.positivePct, label: "Positive" },
    { key: "mixed", pct: b.mixedPct, label: "Mixed" },
    { key: "neutral", pct: b.neutralPct, label: "Neutral" },
    { key: "negative", pct: b.negativePct, label: "Negative" },
  ].filter((s) => s.pct > 0);

  return (
    <div className="report-sentiment">
      <div className="report-sentiment-bar" role="img" aria-label="Sentiment distribution">
        {segments.map((s) => (
          <div
            key={s.key}
            className={`report-sentiment-seg report-sentiment-${s.key}`}
            style={{ width: `${s.pct}%` }}
            title={`${s.label}: ${s.pct}%`}
          />
        ))}
      </div>
      <div className="report-sentiment-legend">
        {segments.map((s) => (
          <span key={s.key} className="report-sentiment-legend-item">
            <span className={`report-sentiment-dot report-sentiment-${s.key}`} />
            {s.label} {s.pct}%
          </span>
        ))}
      </div>
    </div>
  );
}

interface Props {
  report?: ReportPayload | null;
  error?: string;
}

export function ReportPanel({ report, error }: Props) {
  if (error) {
    return (
      <div className="card sim-card-error">
        <h3>Report did not run</h3>
        <p className="sim-error-msg">{error}</p>
        <p className="muted">
          The personas and simulation above were still generated successfully.
        </p>
      </div>
    );
  }

  if (!report) {
    return (
      <p className="muted">
        No report available (the simulation produced no reactions to analyze).
      </p>
    );
  }

  const { result, meta } = report;
  const band = scoreBand(result.goalAchievementScore);

  return (
    <div className="report">
      <div className="report-hero card">
        <ScoreGauge score={result.goalAchievementScore} band={band} />
        <div className="report-hero-body">
          {result.headline && <p className="report-headline">{result.headline}</p>}
          {result.scoreRationale && (
            <p className="report-rationale">{result.scoreRationale}</p>
          )}
          <SentimentBar b={result.sentimentBreakdown} />
        </div>
      </div>

      <div className="meta report-meta">
        <span className={`pill pill-${meta.promptSource}`}>prompt: {meta.promptSource}</span>
        <span className="pill">{meta.model}</span>
        <span className="pill">based on {meta.basis} reactions</span>
        <span className="pill">~${meta.costUsd.toFixed(4)}</span>
        <span className="pill">{(meta.elapsedMs / 1000).toFixed(0)}s</span>
      </div>

      {result.strengths.length > 0 && (
        <section className="report-section">
          <h3 className="report-section-title">What you can achieve</h3>
          <div className="report-cards">
            {result.strengths.map((s, i) => (
              <div key={i} className="card report-item report-strength">
                <div className="report-item-head">
                  <span className="report-item-title">{s.title}</span>
                  <span className="pill sim-sentiment-positive">{s.supportPct}% of audience</span>
                </div>
                <p className="report-item-detail">{s.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {result.improvements.length > 0 && (
        <section className="report-section">
          <h3 className="report-section-title">What to improve</h3>
          <div className="report-cards">
            {result.improvements.map((imp, i) => (
              <div key={i} className="card report-item">
                <div className="report-item-head">
                  <span className="report-item-title">{imp.title}</span>
                  <span className={`pill report-priority-${priorityClass(imp.priority)}`}>
                    {imp.priority} priority
                  </span>
                </div>
                <p className="report-item-detail">{imp.detail}</p>
                {imp.expectedImpact && (
                  <p className="report-impact">Expected impact: {imp.expectedImpact}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {result.keyFindings.length > 0 && (
        <section className="report-section">
          <h3 className="report-section-title">Key findings</h3>
          <ul className="report-findings">
            {result.keyFindings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
