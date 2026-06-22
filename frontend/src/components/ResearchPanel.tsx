import type { Confidence, ResearchSummary } from "../types";

const SECTIONS: { key: keyof ResearchSummary; label: string }[] = [
  { key: "similarCases", label: "Similar cases" },
  { key: "audienceSegments", label: "Audience segments" },
  { key: "publicMotivations", label: "Public motivations" },
  { key: "publicConcerns", label: "Public concerns" },
  { key: "platformInsights", label: "Platform insights" },
  { key: "trendContext", label: "Trend & cultural context" },
  { key: "trustFactors", label: "Trust & credibility factors" },
];

export function ResearchPanel({
  summary,
  confidence,
}: {
  summary: ResearchSummary;
  confidence: Confidence;
}) {
  return (
    <div className="research">
      <div className={`card confidence confidence-${confidence.level.toLowerCase()}`}>
        <span className="confidence-label">Confidence</span>
        <strong className="confidence-level">{confidence.level}</strong>
        <span className="confidence-why">{confidence.why}</span>
      </div>

      <div className="research-grid">
        {SECTIONS.map(({ key, label }) => {
          const items = summary[key] ?? [];
          return (
            <section key={key} className="card research-section">
              <h3>{label}</h3>
              {items.length === 0 ? (
                <p className="muted">No findings.</p>
              ) : (
                <ul>
                  {items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
