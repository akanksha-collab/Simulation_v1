import type { PersonaArchetype } from "../types";

export function ArchetypesPanel({ archetypes }: { archetypes: PersonaArchetype[] }) {
  if (archetypes.length === 0) {
    return <p className="muted">No archetypes generated.</p>;
  }
  return (
    <div className="archetype-grid">
      {archetypes.map((a, i) => (
        <section key={i} className="card archetype">
          <h3>{a.name}</h3>
          {a.audienceRole && <span className="tag">{a.audienceRole}</span>}
          <p>{a.whyRelevant}</p>
        </section>
      ))}
    </div>
  );
}
