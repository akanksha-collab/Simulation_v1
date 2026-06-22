import { useMemo, useState } from "react";
import type { Persona } from "../types";
import { PersonaCard } from "./PersonaCard";
import { PersonaModal } from "./PersonaModal";

export function PersonasPanel({ personas }: { personas: Persona[] }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Persona | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return personas;
    return personas.filter((p) => {
      const haystack = [
        p.name,
        p.archetype,
        p.identity.role,
        ...p.mindset.traits,
        ...p.mindset.values,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [personas, query]);

  return (
    <div className="personas">
      <div className="personas-toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search personas by name, role, trait, value..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="muted">
          {filtered.length} of {personas.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="muted">No personas match &ldquo;{query}&rdquo;.</p>
      ) : (
        <div className="persona-grid">
          {filtered.map((p) => (
            <PersonaCard key={p.id} persona={p} onClick={() => setSelected(p)} />
          ))}
        </div>
      )}

      {selected && (
        <PersonaModal persona={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
