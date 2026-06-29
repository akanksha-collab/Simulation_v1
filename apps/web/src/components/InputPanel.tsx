import type {
  GenerateRequest,
  ExtractPayload,
  ExtractedAttachment,
} from "../types";
import { getAuthToken } from "../auth";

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

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Authenticated URL for an uploaded file's bytes (served from GridFS). */
function fileUrl(fileId: string): string {
  const token = getAuthToken();
  return `/api/files/${fileId}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

function AttachmentCard({ att }: { att: ExtractedAttachment }) {
  const url = att.fileId ? fileUrl(att.fileId) : null;
  const isImage = att.type.startsWith("image/");
  const isVideo = att.type.startsWith("video/");
  const extractedLabel =
    att.method === "gemini" ? "Extracted by vision model" : "Extracted text";

  return (
    <div className="attachment">
      <div className="attachment-head">
        <span className="attachment-name">{att.name}</span>
        <span className="attachment-meta">
          {att.type || "file"} · {humanSize(att.sizeBytes)}
        </span>
      </div>

      {url && isImage && (
        <img className="attachment-media" src={url} alt={att.name} />
      )}
      {url && isVideo && (
        <video className="attachment-media" src={url} controls preload="metadata" />
      )}
      {url && !isImage && !isVideo && (
        <a className="attachment-download" href={url} target="_blank" rel="noreferrer">
          Download / open file
        </a>
      )}
      {!url && (
        <p className="attachment-note muted">
          The original file isn't available, but the text read from it is shown below.
        </p>
      )}

      {att.text.trim() && (
        <details className="attachment-extract">
          <summary>{extractedLabel}</summary>
          <div className="attachment-extract-body">{att.text}</div>
        </details>
      )}
    </div>
  );
}

export function InputPanel({
  request,
  extraction,
}: {
  request?: GenerateRequest | null;
  extraction?: ExtractPayload | null;
}) {
  if (!request) {
    return <p className="muted">No input available for this run.</p>;
  }

  const attachments = extraction?.attachments ?? [];

  return (
    <div className="card form input-readback">
      {FIELDS.map(({ key, label, hint }) => {
        const value = (request[key] ?? "").trim();
        // Attachments only attach to the Content and Historical-data fields.
        const fieldFiles =
          key === "content" || key === "historicalData"
            ? attachments.filter((a) => a.field === key)
            : [];
        const hasFiles = fieldFiles.length > 0;
        return (
          <div key={key} className="field">
            <span className="field-label">{label}</span>
            <span className="field-hint">{hint}</span>
            {value ? (
              <div className="field-value">{value}</div>
            ) : hasFiles ? null : (
              <div className="field-value field-value-empty">Not provided.</div>
            )}
            {hasFiles && (
              <div className="attachments">
                {fieldFiles.map((att, i) => (
                  <AttachmentCard key={att.fileId ?? `${att.name}-${i}`} att={att} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
