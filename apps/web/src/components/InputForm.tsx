import { useRef, useState } from "react";
import type { GenerateRequest, GenerateFiles } from "../types";

interface Props {
  onSubmit: (payload: GenerateRequest, files: GenerateFiles) => void;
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

// Files the user can attach. Images and video are described by a vision model;
// PDFs/docs/spreadsheets/text are extracted to text. Mirrors the server filter.
const ACCEPT =
  "image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.json";

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function InputForm({ onSubmit, error }: Props) {
  const [content, setContent] = useState("");
  const [userGoal, setUserGoal] = useState("");
  const [audienceQuestions, setAudienceQuestions] = useState("");
  const [historicalData, setHistoricalData] = useState("");
  const [additionalInstructions, setAdditionalInstructions] = useState("");
  const [contentFiles, setContentFiles] = useState<File[]>([]);
  const [historicalFiles, setHistoricalFiles] = useState<File[]>([]);

  // Content can be satisfied by typed text OR an attached file.
  const ready =
    (content.trim() || contentFiles.length > 0) &&
    userGoal.trim() &&
    audienceQuestions.trim();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    onSubmit(
      {
        content,
        userGoal,
        audienceQuestions,
        historicalData,
        additionalInstructions,
      },
      { content: contentFiles, historicalData: historicalFiles }
    );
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
        files={contentFiles}
        onFiles={setContentFiles}
      >
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          placeholder="Paste or describe the content / product / announcement — or attach an image, video, or file…"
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
        hint="Optional — past results, customer data, prior launches. Attach CSVs, PDFs, or spreadsheets."
        files={historicalFiles}
        onFiles={setHistoricalFiles}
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
  files,
  onFiles,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
  /** When provided, renders a "+" attach control and file chips for this field. */
  files?: File[];
  onFiles?: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const attachable = Boolean(onFiles);

  function addFiles(list: FileList | null) {
    if (!list || !onFiles) return;
    const incoming = Array.from(list);
    // De-dupe by name+size so re-picking the same file doesn't double it.
    const merged = [...(files ?? [])];
    for (const f of incoming) {
      if (!merged.some((m) => m.name === f.name && m.size === f.size)) {
        merged.push(f);
      }
    }
    onFiles(merged);
    if (inputRef.current) inputRef.current.value = "";
  }

  function removeFile(idx: number) {
    if (!onFiles || !files) return;
    onFiles(files.filter((_, i) => i !== idx));
  }

  return (
    <label className="field">
      <span className="field-label">
        {label}
        {required && <span className="req">*</span>}
        {attachable && (
          <button
            type="button"
            className="attach-btn"
            title="Attach an image, video, or file"
            aria-label={`Attach a file to ${label}`}
            onClick={(e) => {
              e.preventDefault();
              inputRef.current?.click();
            }}
          >
            + file
          </button>
        )}
      </span>
      {hint && <span className="field-hint">{hint}</span>}
      {children}
      {attachable && (
        <>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            multiple
            className="attach-input"
            onChange={(e) => addFiles(e.target.files)}
          />
          {files && files.length > 0 && (
            <div className="attach-chips">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="chip" title={f.name}>
                  <span className="chip-name">{f.name}</span>
                  <span className="chip-size">{fmtSize(f.size)}</span>
                  <button
                    type="button"
                    className="chip-remove"
                    aria-label={`Remove ${f.name}`}
                    onClick={(e) => {
                      e.preventDefault();
                      removeFile(i);
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </label>
  );
}
