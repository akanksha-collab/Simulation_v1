import type { GenerateRequest } from "../types";

// Mirrors the "New research" form fields so the Input tab reads back
// what the user entered, in the same order and with the same labels.
const FIELDS: { key: keyof GenerateRequest; label: string; hint: string }[] = [
  {
    key: "content",
    label: "Content / Product / Ad / Announcement",
    hint: "The thing you wanted feedback on — a product, ad, blog, pricing change, etc.",
  },
  {
    key: "userGoal",
    label: "What are you trying to do",
    hint: "Your goal.",
  },
  {
    key: "audienceQuestions",
    label: "What do you want to learn from the audience",
    hint: "The questions behind this research.",
  },
  {
    key: "historicalData",
    label: "Historical data",
    hint: "Optional — past results, customer data, prior launches.",
  },
  {
    key: "additionalInstructions",
    label: "Additional instructions",
    hint: "Optional — constraints, focus areas, tone.",
  },
];

export function InputPanel({ request }: { request?: GenerateRequest | null }) {
  if (!request) {
    return <p className="muted">No input available for this run.</p>;
  }

  return (
    <div className="card form input-readback">
      {FIELDS.map(({ key, label, hint }) => {
        const value = (request[key] ?? "").trim();
        return (
          <div key={key} className="field">
            <span className="field-label">{label}</span>
            <span className="field-hint">{hint}</span>
            {value ? (
              <div className="field-value">{value}</div>
            ) : (
              <div className="field-value field-value-empty">Not provided.</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
