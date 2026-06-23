import type { Persona } from "../types";

function ageLabel(range: number[]): string {
  if (range.length >= 2) return `${range[0]}–${range[1]}`;
  if (range.length === 1) return `${range[0]}`;
  return "";
}

export function PersonaCard({
  persona,
  onClick,
}: {
  persona: Persona;
  onClick: () => void;
}) {
  const age = ageLabel(persona.identity.ageRange);
  return (
    <button className="card persona-card" onClick={onClick}>
      <div className="persona-card-head">
        <h3>{persona.name}</h3>
        {persona.archetype && <span className="tag">{persona.archetype}</span>}
      </div>
      <p className="persona-role">
        {persona.identity.role}
        {age && <span className="muted"> &middot; {age}</span>}
      </p>
      {persona.mindset.traits.length > 0 && (
        <div className="chips">
          {persona.mindset.traits.slice(0, 4).map((t, i) => (
            <span key={i} className="chip">
              {t}
            </span>
          ))}
        </div>
      )}
      <span className="persona-card-more">View detail &rarr;</span>
    </button>
  );
}
