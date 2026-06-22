import type { QuestionsToAskPersonas } from "../types";

const GROUPS: { key: keyof QuestionsToAskPersonas; label: string; hint: string }[] = [
  {
    key: "basedOnUserGoal",
    label: "Based on your goal",
    hint: "Directly tied to what you want to learn.",
  },
  {
    key: "crossQuestions",
    label: "Cross-questions",
    hint: "Challenge assumptions and surface hidden concerns.",
  },
  {
    key: "improvementQuestions",
    label: "Improvement questions",
    hint: "What to change, clarify, remove, or emphasize.",
  },
];

export function QuestionsPanel({ questions }: { questions: QuestionsToAskPersonas }) {
  return (
    <div className="questions-grid">
      {GROUPS.map(({ key, label, hint }) => {
        const items = questions[key] ?? [];
        return (
          <section key={key} className="card questions-section">
            <h3>{label}</h3>
            <p className="field-hint">{hint}</p>
            {items.length === 0 ? (
              <p className="muted">None.</p>
            ) : (
              <ol>
                {items.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
