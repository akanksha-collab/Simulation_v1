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

// MIME types the server accepts beyond the image/*, video/*, text/* prefixes.
// Mirrors isAllowedUpload() in apps/api/src/index.ts.
const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.ms-excel", // .xls
]);

// Fallback for browsers that report an empty MIME (common for .md/.csv/.txt).
const ALLOWED_EXT = new Set([
  ".pdf", ".json", ".docx", ".xlsx", ".xls",
  ".csv", ".txt", ".md", ".tsv", ".log",
]);

// Per-file size cap. Mirrors MEDIA_MAX_FILE_MB on the server (apps/api/src/
// config.ts) so we can warn before a large upload instead of failing the run
// with a generic 400. Keep in sync if the server default changes.
const MAX_FILE_MB = 100;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

// True when the server would accept this file. The picker's `accept` attribute
// is only a hint — users can still pick "All files" or drag-drop — so we
// re-check here and warn instead of letting the whole request 400 on submit.
function isSupportedFile(file: File): boolean {
  const mime = file.type;
  if (mime.startsWith("image/") || mime.startsWith("video/")) return true;
  if (mime.startsWith("text/")) return true;
  if (ALLOWED_MIME.has(mime)) return true;
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  return ALLOWED_EXT.has(ext);
}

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
  const [warning, setWarning] = useState<string | null>(null);

  function addFiles(list: FileList | null) {
    if (!list || !onFiles) return;
    const incoming = Array.from(list);
    // Reject before upload so the server doesn't 400 the whole run: bad type
    // first, then oversized. A file can only land in one bucket.
    const supported: File[] = [];
    const badType: File[] = [];
    const tooLarge: File[] = [];
    for (const f of incoming) {
      if (!isSupportedFile(f)) badType.push(f);
      else if (f.size > MAX_FILE_BYTES) tooLarge.push(f);
      else supported.push(f);
    }
    if (supported.length) {
      // De-dupe by name+size so re-picking the same file doesn't double it.
      const merged = [...(files ?? [])];
      for (const f of supported) {
        if (!merged.some((m) => m.name === f.name && m.size === f.size)) {
          merged.push(f);
        }
      }
      onFiles(merged);
    }
    const messages: string[] = [];
    if (badType.length) {
      messages.push(
        `Unsupported file ${badType.length > 1 ? "types" : "type"}: ${badType
          .map((f) => f.name)
          .join(", ")}. Allowed: images, video, PDF, Word, Excel, and text files.`
      );
    }
    if (tooLarge.length) {
      messages.push(
        `Over the ${MAX_FILE_MB} MB limit: ${tooLarge
          .map((f) => `${f.name} (${fmtSize(f.size)})`)
          .join(", ")}.`
      );
    }
    setWarning(messages.length ? messages.join(" ") : null);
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
          {warning && (
            <span className="field-warning" role="alert">
              {warning}
            </span>
          )}
        </>
      )}
    </label>
  );
}
