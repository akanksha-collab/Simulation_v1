import { useMemo, useState } from "react";
import type { SimulationPayload, SimulationResponse } from "../types";

/** Map a free-text sentiment to a coarse bucket for color coding. */
function sentimentClass(sentiment: string): "positive" | "negative" | "mixed" {
  const s = sentiment.toLowerCase();
  if (/(positive|enthusiastic|supportive|excited|favou?rable)/.test(s)) return "positive";
  if (/(negative|skeptical|sceptical|concerned|opposed|hostile|frustrated)/.test(s))
    return "negative";
  return "mixed";
}

function SimulationCard({ r }: { r: SimulationResponse }) {
  const [open, setOpen] = useState(false);
  const bucket = sentimentClass(r.sentiment);

  return (
    <section className={`card sim-card ${r.error ? "sim-card-error" : ""}`}>
      <button
        className="sim-card-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="sim-name">{r.personaName || r.personaId || "Persona"}</span>
        {r.error ? (
          <span className="pill sim-sentiment-negative">failed</span>
        ) : (
          <span className={`pill sim-sentiment-${bucket}`}>{r.sentiment}</span>
        )}
        <span className="sim-toggle">{open ? "−" : "+"}</span>
      </button>

      {r.error ? (
        <p className="sim-error-msg">{r.error}</p>
      ) : (
        <>
          {r.overallReaction && <p className="sim-reaction">{r.overallReaction}</p>}
          {open && (
            <ol className="sim-answers">
              {r.answers.map((a, i) => (
                <li key={i}>
                  <p className="sim-q">{a.question}</p>
                  <p className="sim-a">{a.answer}</p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

interface Props {
  simulation?: SimulationPayload | null;
  error?: string;
}

export function SimulationPanel({ simulation, error }: Props) {
  const [query, setQuery] = useState("");

  const responses = simulation?.result.responses ?? [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return responses;
    return responses.filter((r) =>
      [r.personaName, r.sentiment, r.overallReaction, ...r.answers.map((a) => a.answer)]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [responses, query]);

  if (error) {
    return (
      <div className="card sim-card-error">
        <h3>Simulation did not run</h3>
        <p className="sim-error-msg">{error}</p>
        <p className="muted">
          The personas above were still generated successfully. You can retry the
          simulation via <code>POST /api/simulate</code>.
        </p>
      </div>
    );
  }

  if (!simulation || responses.length === 0) {
    return <p className="muted">No simulation results available.</p>;
  }

  const { meta } = simulation;

  return (
    <div className="simulation">
      <div className="sim-summary card">
        <div>
          <strong>{meta.succeeded}</strong> of {meta.personaCount} personas reacted
          {meta.failed > 0 && <span className="muted"> · {meta.failed} failed</span>}
        </div>
        <div className="meta">
          <span className={`pill pill-${meta.promptSource}`}>prompt: {meta.promptSource}</span>
          <span className="pill">{meta.model}</span>
          <span className="pill">~${meta.costUsd.toFixed(4)}</span>
          <span className="pill">{(meta.elapsedMs / 1000).toFixed(0)}s</span>
        </div>
      </div>

      <div className="personas-toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search reactions by persona, sentiment, or answer text..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="muted">
          {filtered.length} of {responses.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="muted">No reactions match &ldquo;{query}&rdquo;.</p>
      ) : (
        <div className="sim-list">
          {filtered.map((r) => (
            <SimulationCard key={r.personaId || r.personaName} r={r} />
          ))}
        </div>
      )}
    </div>
  );
}
