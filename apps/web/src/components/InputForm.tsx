import { useState } from "react";
import type { GenerateRequest } from "../types";

interface Props {
  onSubmit: (payload: GenerateRequest) => void;
  error: string | null;
}

const EXAMPLE: GenerateRequest = {
  content:
    "We're launching a $12/month AI note-taking app that auto-summarizes meetings and turns them into action items.",
  userGoal:
    "Validate whether knowledge workers will pay monthly for automated meeting notes, and which messaging lands.",
  audienceQuestions:
    "Would they trust AI with meeting content? What would make them switch from free tools? What price feels fair?",
  historicalData: "",
  additionalInstructions: "",
};

export function InputForm({ onSubmit, error }: Props) {
  const [content, setContent] = useState("");
  const [userGoal, setUserGoal] = useState("");
  const [audienceQuestions, setAudienceQuestions] = useState("");
  const [historicalData, setHistoricalData] = useState("");
  const [additionalInstructions, setAdditionalInstructions] = useState("");

  const ready = content.trim() && userGoal.trim() && audienceQuestions.trim();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    onSubmit({
      content,
      userGoal,
      audienceQuestions,
      historicalData,
      additionalInstructions,
    });
  }

  function loadExample() {
    setContent(EXAMPLE.content);
    setUserGoal(EXAMPLE.userGoal);
    setAudienceQuestions(EXAMPLE.audienceQuestions);
    setHistoricalData(EXAMPLE.historicalData ?? "");
    setAdditionalInstructions(EXAMPLE.additionalInstructions ?? "");
  }

  return (
    <form className="card form" onSubmit={submit}>
      {error && <div className="banner banner-error">{error}</div>}

      <Field
        label="Content / Product / Ad / Announcement"
        required
        hint="The thing you want feedback on — a product, ad, blog, pricing change, etc."
      >
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          placeholder="Paste or describe the content / product / announcement..."
        />
      </Field>

      <Field label="What are you trying to do" required hint="Your goal.">
        <textarea
          value={userGoal}
          onChange={(e) => setUserGoal(e.target.value)}
          rows={3}
          placeholder="e.g. Validate demand and find the messaging that resonates."
        />
      </Field>

      <Field
        label="What do you want to learn from the audience"
        required
        hint="The questions behind this research."
      >
        <textarea
          value={audienceQuestions}
          onChange={(e) => setAudienceQuestions(e.target.value)}
          rows={3}
          placeholder="e.g. Would they trust it? What would make them switch? Fair price?"
        />
      </Field>

      <Field
        label="Historical data"
        hint="Optional — past results, customer data, prior launches."
      >
        <textarea
          value={historicalData}
          onChange={(e) => setHistoricalData(e.target.value)}
          rows={2}
          placeholder="Optional"
        />
      </Field>

      <Field
        label="Additional instructions"
        hint="Optional — constraints, focus areas, tone."
      >
        <textarea
          value={additionalInstructions}
          onChange={(e) => setAdditionalInstructions(e.target.value)}
          rows={2}
          placeholder="Optional"
        />
      </Field>

      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={loadExample}>
          Load example
        </button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>
          Generate research &amp; personas
        </button>
      </div>
      <p className="form-note">
        Runs live web research, then generates 50 personas. Takes ~6&ndash;15
        minutes.
      </p>
    </form>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {required && <span className="req">*</span>}
      </span>
      {hint && <span className="field-hint">{hint}</span>}
      {children}
    </label>
  );
}
