import { useMemo, useState } from "react";
import type { Persona, SimulationPayload, SimulationResponse } from "../types";
import { PersonaModal } from "./PersonaModal";
import { PersonasPanel } from "./PersonasPanel";

/** Strip a leading "1. " / "2) " enumeration so it doesn't duplicate the <ol>. */
function stripLeadingNumber(text: string): string {
  return text.replace(/^\s*\d+\s*[.)]\s*/, "");
}

/** Map a free-text sentiment to a coarse bucket for color coding. */
function sentimentClass(sentiment: string): "positive" | "negative" | "mixed" {
  const s = sentiment.toLowerCase();
  if (/(positive|enthusiastic|supportive|excited|favou?rable)/.test(s)) return "positive";
  if (/(negative|skeptical|sceptical|concerned|opposed|hostile|frustrated)/.test(s))
    return "negative";
  return "mixed";
}

function SimulationCard({
  r,
  persona,
  onViewProfile,
}: {
  r: SimulationResponse;
  persona?: Persona;
  onViewProfile: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bucket = sentimentClass(r.sentiment);

  return (
    <section className={`card sim-card ${r.error ? "sim-card-error" : ""}`}>
      <div className="sim-card-head-row">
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
        {persona && (
          <button className="btn btn-ghost sim-profile-btn" onClick={onViewProfile}>
            View profile
          </button>
        )}
      </div>

      {r.error ? (
        <p className="sim-error-msg">{r.error}</p>
      ) : (
        <>
          {r.overallReaction && <p className="sim-reaction">{r.overallReaction}</p>}
          {open && (
            <ol className="sim-answers">
              {r.answers.map((a, i) => (
                <li key={i}>
                  <p className="sim-q">{stripLeadingNumber(a.question)}</p>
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
  personas: Persona[];
}

export function SimulationPanel({ simulation, error, personas }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Persona | null>(null);

  // Look up the full persona profile behind each simulation reaction, by id
  // first then by name as a fallback.
  const personaById = useMemo(() => {
    const m = new Map<string, Persona>();
    for (const p of personas) {
      if (p.id) m.set(p.id, p);
      if (p.name) m.set(p.name.toLowerCase(), p);
    }
    return m;
  }, [personas]);

  function lookup(r: SimulationResponse): Persona | undefined {
    return (
      personaById.get(r.personaId) ??
      personaById.get((r.personaName || "").toLowerCase())
    );
  }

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

  // No simulation to show — fall back to the generated personas so their
  // profiles are still accessible from this tab.
  if (error || !simulation || responses.length === 0) {
    return (
      <div className="simulation">
        {error ? (
          <div className="card sim-card-error">
            <h3>Simulation did not run</h3>
            <p className="sim-error-msg">{error}</p>
            <p className="muted">
              The personas below were still generated successfully. You can retry the
              simulation via <code>POST /api/simulate</code>.
            </p>
          </div>
        ) : (
          <p className="muted">
            No simulation results available — showing the generated personas.
          </p>
        )}
        <PersonasPanel personas={personas} />
      </div>
    );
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
          {filtered.map((r) => {
            const persona = lookup(r);
            return (
              <SimulationCard
                key={r.personaId || r.personaName}
                r={r}
                persona={persona}
                onViewProfile={() => persona && setSelected(persona)}
              />
            );
          })}
        </div>
      )}

      {selected && (
        <PersonaModal persona={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
