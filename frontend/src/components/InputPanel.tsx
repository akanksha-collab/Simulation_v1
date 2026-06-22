import type { GenerateRequest } from "../types";

const FIELDS: { key: keyof GenerateRequest; label: string }[] = [
  { key: "content", label: "Content" },
  { key: "userGoal", label: "User goal" },
  { key: "audienceQuestions", label: "Audience questions" },
  { key: "historicalData", label: "Historical data" },
  { key: "additionalInstructions", label: "Additional instructions" },
];

export function InputPanel({ request }: { request?: GenerateRequest | null }) {
  if (!request) {
    return <p className="muted">No input available for this run.</p>;
  }

  return (
    <div className="research-grid">
      {FIELDS.map(({ key, label }) => {
        const value = (request[key] ?? "").trim();
        return (
          <section key={key} className="card research-section">
            <h3>{label}</h3>
            {value ? (
              <p style={{ whiteSpace: "pre-wrap" }}>{value}</p>
            ) : (
              <p className="muted">Not provided.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
