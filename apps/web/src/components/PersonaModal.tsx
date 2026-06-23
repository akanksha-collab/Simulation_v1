import { useEffect } from "react";
import type { Persona } from "../types";

function ageLabel(range: number[]): string {
  if (range.length >= 2) return `${range[0]}–${range[1]}`;
  if (range.length === 1) return `${range[0]}`;
  return "—";
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="detail-block">
      <h4>{title}</h4>
      <ul>
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </div>
  );
}

export function PersonaModal({
  persona,
  onClose,
}: {
  persona: Persona;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <div>
            <h2>{persona.name}</h2>
            <p className="muted">
              {persona.identity.role}
              {persona.archetype && ` · ${persona.archetype}`}
            </p>
          </div>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="modal-body">
          {persona.bio && <p className="persona-bio">{persona.bio}</p>}

          <div className="identity-row">
            <span>
              <strong>Age</strong> {ageLabel(persona.identity.ageRange)}
            </span>
            <span>
              <strong>Location</strong> {persona.identity.location || "—"}
            </span>
            <span>
              <strong>Life stage</strong> {persona.identity.lifeStage || "—"}
            </span>
            <span>
              <strong>Knowledge</strong> {persona.behavior.knowledgeLevel || "—"}
            </span>
          </div>

          <div className="detail-grid">
            <List title="Traits" items={persona.mindset.traits} />
            <List title="Beliefs" items={persona.mindset.beliefs} />
            <List title="Values" items={persona.mindset.values} />
            <List title="Goals" items={persona.mindset.goals} />
            <List title="Needs" items={persona.needs} />
            <List title="Pain points" items={persona.painPoints} />
            <List title="Channels" items={persona.behavior.channels} />
            <List title="Habits" items={persona.behavior.habits} />
          </div>
        </div>
      </div>
    </div>
  );
}
