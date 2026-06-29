import { useState } from "react";
import type { GenerateRequest, GenerateResponse } from "../types";
import { ResearchPanel } from "./ResearchPanel";
import { ArchetypesPanel } from "./ArchetypesPanel";
import { QuestionsPanel } from "./QuestionsPanel";
import { SimulationPanel } from "./SimulationPanel";
import { ReportPanel } from "./ReportPanel";
import { InputPanel } from "./InputPanel";
import { downloadReportPdf } from "../pdf";
import { summarizeSteps, fmtUsd, fmtSecs } from "../steps";

type Tab = "report" | "input" | "research" | "questions" | "simulation";

interface Props {
  data: GenerateResponse;
  request?: GenerateRequest | null;
  onReset: () => void;
  /** Live server logs captured during this run (empty for runs opened from History). */
  logs?: string[];
}

export function ResultView({ data, request, onReset, logs = [] }: Props) {
  const { result, meta, simulation, simulationError, report, reportError } = data;
  // The report is the headline deliverable — default to it when present.
  const [tab, setTab] = useState<Tab>(report ? "report" : "simulation");
  const [showDetails, setShowDetails] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const simCount = simulation?.result.responses.length;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "report", label: "Report" },
    { id: "input", label: "Input" },
    { id: "research", label: "Research", count: result.personaArchetypes.length },
    { id: "questions", label: "Questions" },
    { id: "simulation", label: "Simulation", count: simCount ?? result.personas.length },
  ];

  const { steps, totalCostUsd, totalElapsedMs } = summarizeSteps(data);

  return (
    <div className="result">
      <div className="result-toolbar">
        <button className="btn btn-primary" onClick={onReset}>
          &larr; New research
        </button>

        <div className="run-details">
          <button
            className="btn btn-ghost run-toggle"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((v) => !v)}
          >
            <span className="tnum">{fmtUsd(totalCostUsd)}</span> &middot;{" "}
            <span className="tnum">{fmtSecs(totalElapsedMs)}</span>
            <span className="chev" aria-hidden="true">
              ▾
            </span>
          </button>
          {showDetails && (
            <div className="run-popover">
              <span className={`pill pill-${meta.promptSource}`}>
                prompt: {meta.promptSource}
              </span>
              <span className="pill">{meta.searches} web searches</span>
              {steps
                // Extraction only ran if files were attached — hide it otherwise
                // rather than showing a noisy "Extraction: —" on text-only runs.
                .filter((s) => s.present || s.key !== "extraction")
                .map((s) => (
                  <span key={s.key} className="pill" title={s.label}>
                    {s.label.split(" ")[0]}:{" "}
                    {s.present ? `${fmtUsd(s.costUsd)} · ${fmtSecs(s.elapsedMs)}` : "—"}
                  </span>
                ))}
              <span className="pill pill-langfuse">
                Total: {fmtUsd(totalCostUsd)} · {fmtSecs(totalElapsedMs)}
              </span>
            </div>
          )}
        </div>

        {logs.length > 0 && (
          <button
            type="button"
            className={`log-toggle${showLogs ? " is-active" : ""}`}
            aria-expanded={showLogs}
            aria-label={showLogs ? "Hide run logs" : "Show run logs"}
            title="Show server logs from this run"
            onClick={() => setShowLogs((v) => !v)}
          >
            ⓘ
            <span className="log-toggle-count">{logs.length}</span>
          </button>
        )}

        <button
          className="btn btn-primary"
          onClick={() => {
            downloadReportPdf(data, request).catch((err) => {
              console.error("PDF download failed", err);
              alert("Sorry, the PDF could not be generated. Please try again.");
            });
          }}
        >
          Download PDF
        </button>
      </div>

      {showLogs && logs.length > 0 && (
        <div className="log-panel" role="log">
          {logs.map((line, i) => (
            <div key={i} className="log-line">
              {line}
            </div>
          ))}
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`tab ${tab === t.id ? "tab-active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.count !== undefined && <span className="tab-count">{t.count}</span>}
          </button>
        ))}
      </div>

      <div className="tab-panel">
        {tab === "report" && (
          <ReportPanel report={report} error={reportError} />
        )}
        {tab === "input" && (
          <InputPanel request={request} extraction={data.extraction} />
        )}
        {tab === "research" && (
          <div className="research-merged">
            <ResearchPanel
              summary={result.researchSummary}
              confidence={result.confidence}
            />
            <section className="merged-section">
              <h2 className="section-heading">Persona archetypes</h2>
              <ArchetypesPanel archetypes={result.personaArchetypes} />
            </section>
          </div>
        )}
        {tab === "questions" && (
          <QuestionsPanel questions={result.questionsToAskPersonas} />
        )}
        {tab === "simulation" && (
          <SimulationPanel
            simulation={simulation}
            error={simulationError}
            personas={result.personas}
          />
        )}
      </div>
    </div>
  );
}
