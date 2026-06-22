import { useState } from "react";
import type { GenerateRequest, GenerateResponse } from "../types";
import { ResearchPanel } from "./ResearchPanel";
import { ArchetypesPanel } from "./ArchetypesPanel";
import { PersonasPanel } from "./PersonasPanel";
import { QuestionsPanel } from "./QuestionsPanel";
import { SimulationPanel } from "./SimulationPanel";
import { ReportPanel } from "./ReportPanel";
import { InputPanel } from "./InputPanel";
import { downloadReportPdf } from "../pdf";
import { summarizeSteps, fmtUsd, fmtSecs } from "../steps";

type Tab =
  | "report"
  | "input"
  | "research"
  | "archetypes"
  | "personas"
  | "questions"
  | "simulation";

interface Props {
  data: GenerateResponse;
  request?: GenerateRequest | null;
  onReset: () => void;
}

export function ResultView({ data, request, onReset }: Props) {
  const { result, meta, simulation, simulationError, report, reportError } = data;
  // The report is the headline deliverable — default to it when present.
  const [tab, setTab] = useState<Tab>(report ? "report" : "personas");

  const simCount = simulation?.result.responses.length;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "report", label: "Report" },
    { id: "input", label: "Input" },
    { id: "research", label: "Research" },
    { id: "archetypes", label: "Archetypes", count: result.personaArchetypes.length },
    { id: "personas", label: "Personas", count: result.personas.length },
    { id: "questions", label: "Questions" },
    { id: "simulation", label: "Simulation", count: simCount },
  ];

  const { steps, totalCostUsd, totalElapsedMs } = summarizeSteps(data);

  return (
    <div className="result">
      <div className="result-toolbar">
        <button className="btn btn-ghost" onClick={onReset}>
          &larr; New research
        </button>
        <div className="meta">
          <span className={`pill pill-${meta.promptSource}`}>
            prompt: {meta.promptSource}
          </span>
          <span className="pill">{meta.searches} web searches</span>
          {steps.map((s) => (
            <span key={s.key} className="pill" title={s.label}>
              {s.label.split(" ")[0]}:{" "}
              {s.present ? `${fmtUsd(s.costUsd)} · ${fmtSecs(s.elapsedMs)}` : "—"}
            </span>
          ))}
          <span className="pill pill-langfuse">
            Total: {fmtUsd(totalCostUsd)} · {fmtSecs(totalElapsedMs)}
          </span>
        </div>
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
        {tab === "input" && <InputPanel request={request} />}
        {tab === "research" && (
          <ResearchPanel summary={result.researchSummary} confidence={result.confidence} />
        )}
        {tab === "archetypes" && (
          <ArchetypesPanel archetypes={result.personaArchetypes} />
        )}
        {tab === "personas" && <PersonasPanel personas={result.personas} />}
        {tab === "questions" && (
          <QuestionsPanel questions={result.questionsToAskPersonas} />
        )}
        {tab === "simulation" && (
          <SimulationPanel simulation={simulation} error={simulationError} />
        )}
      </div>
    </div>
  );
}
