import { useState } from "react";
import type { GenerateResponse } from "../types";
import { ResearchPanel } from "./ResearchPanel";
import { ArchetypesPanel } from "./ArchetypesPanel";
import { PersonasPanel } from "./PersonasPanel";
import { QuestionsPanel } from "./QuestionsPanel";
import { SimulationPanel } from "./SimulationPanel";
import { ReportPanel } from "./ReportPanel";

type Tab =
  | "report"
  | "research"
  | "archetypes"
  | "personas"
  | "questions"
  | "simulation";

interface Props {
  data: GenerateResponse;
  onReset: () => void;
}

export function ResultView({ data, onReset }: Props) {
  const { result, meta, simulation, simulationError, report, reportError } = data;
  // The report is the headline deliverable — default to it when present.
  const [tab, setTab] = useState<Tab>(report ? "report" : "personas");

  const simCount = simulation?.result.responses.length;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "report", label: "Report" },
    { id: "research", label: "Research" },
    { id: "archetypes", label: "Archetypes", count: result.personaArchetypes.length },
    { id: "personas", label: "Personas", count: result.personas.length },
    { id: "questions", label: "Questions" },
    { id: "simulation", label: "Simulation", count: simCount },
  ];

  function download() {
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "persona-research.json";
    a.click();
    URL.revokeObjectURL(url);
  }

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
          <span className="pill">~${meta.costUsd.toFixed(2)}</span>
          <span className="pill">{(meta.elapsedMs / 1000).toFixed(0)}s</span>
        </div>
        <button className="btn btn-primary" onClick={download}>
          Download JSON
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
