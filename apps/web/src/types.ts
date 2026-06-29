export interface ResearchSummary {
  similarCases: string[];
  audienceSegments: string[];
  publicConcerns: string[];
  publicMotivations: string[];
  platformInsights: string[];
  trendContext: string[];
  trustFactors: string[];
}

export interface PersonaArchetype {
  name: string;
  whyRelevant: string;
  audienceRole: string;
}

export interface Persona {
  id: string;
  name: string;
  archetype: string;
  identity: {
    ageRange: number[];
    location: string;
    role: string;
    lifeStage: string;
  };
  bio: string;
  mindset: {
    traits: string[];
    beliefs: string[];
    values: string[];
    goals: string[];
  };
  behavior: {
    channels: string[];
    habits: string[];
    knowledgeLevel: string;
  };
  needs: string[];
  painPoints: string[];
}

export interface QuestionsToAskPersonas {
  basedOnUserGoal: string[];
  crossQuestions: string[];
  improvementQuestions: string[];
}

export interface Confidence {
  level: string;
  why: string;
}

export interface PersonaResult {
  researchSummary: ResearchSummary;
  personaArchetypes: PersonaArchetype[];
  personas: Persona[];
  questionsToAskPersonas: QuestionsToAskPersonas;
  confidence: Confidence;
}

export interface GenerateMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: { input: number; output: number };
  searches: number;
  costUsd: number;
  elapsedMs: number;
  personaCount: number;
  batches: number;
}

export interface ExtractMeta {
  /** Gemini model used, or "local" when every file was parsed in code. */
  model: string;
  usage: { input: number; output: number };
  costUsd: number;
  elapsedMs: number;
  fileCount: number;
  files: { name: string; type: string; method: "code" | "gemini" }[];
}

/** One uploaded file: its persisted bytes (GridFS) + the text read from it. */
export interface ExtractedAttachment {
  /** GridFS file id; null if the upload failed (no media preview, text only). */
  fileId: string | null;
  name: string;
  type: string;
  sizeBytes: number;
  field: "content" | "historicalData";
  method: "code" | "gemini";
  text: string;
}

export interface ExtractPayload {
  meta: ExtractMeta;
  attachments: ExtractedAttachment[];
}

export interface SimulationAnswerItem {
  question: string;
  answer: string;
}

export interface SimulationResponse {
  personaId: string;
  personaName: string;
  answers: SimulationAnswerItem[];
  overallReaction: string;
  sentiment: string;
  /** Set when this persona's simulation call failed. */
  error?: string;
}

export interface SimulateResult {
  responses: SimulationResponse[];
}

export interface SimulateMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: { input: number; output: number };
  costUsd: number;
  elapsedMs: number;
  personaCount: number;
  succeeded: number;
  failed: number;
  concurrency: number;
}

export interface SimulationPayload {
  result: SimulateResult;
  meta: SimulateMeta;
}

export interface SentimentBreakdown {
  positive: number;
  neutral: number;
  negative: number;
  mixed: number;
  positivePct: number;
  neutralPct: number;
  negativePct: number;
  mixedPct: number;
}

export interface ReportStrength {
  title: string;
  detail: string;
  /** Estimated share of personas (0–100) that reflected this. */
  supportPct: number;
}

export interface ReportImprovement {
  title: string;
  detail: string;
  priority: string; // "high" | "medium" | "low"
  expectedImpact: string;
}

export interface ReportResult {
  goalAchievementScore: number; // 0–100
  headline: string;
  scoreRationale: string;
  strengths: ReportStrength[];
  improvements: ReportImprovement[];
  keyFindings: string[];
  sentimentBreakdown: SentimentBreakdown;
}

export interface ReportMeta {
  promptSource: "langfuse" | "fallback";
  model: string;
  usage: { input: number; output: number };
  costUsd: number;
  elapsedMs: number;
  /** Number of non-errored reactions the report was based on. */
  basis: number;
}

export interface ReportPayload {
  result: ReportResult;
  meta: ReportMeta;
}

export interface GenerateResponse {
  /** Id of the saved run in MongoDB (absent if the save failed). */
  id?: string;
  result: PersonaResult;
  meta: GenerateMeta;
  /** Phase 0 media → text extraction (null/absent when no files were attached). */
  extraction?: ExtractPayload | null;
  /** Auto-run persona simulation (null if it could not run). */
  simulation?: SimulationPayload | null;
  /** Set when the auto-run simulation failed; personas still returned. */
  simulationError?: string;
  /** Auto-run report (null if it could not run). */
  report?: ReportPayload | null;
  /** Set when the auto-run report failed; personas + simulation still returned. */
  reportError?: string;
  /** Server progress logs captured during the run (shown behind the ⓘ button). */
  logs?: string[];
}

export interface GenerateRequest {
  content: string;
  userGoal: string;
  audienceQuestions: string;
  historicalData?: string;
  additionalInstructions?: string;
}

/** Files attached to the Content and Historical-data fields (Phase 0 input). */
export interface GenerateFiles {
  content: File[];
  historicalData: File[];
}

/** Denormalized fields shown in the History list (matches backend RunSummary). */
export interface RunSummary {
  headline: string | null;
  score: number | null;
  personaCount: number;
  contentPreview: string;
  goalPreview: string;
  totalCostUsd: number;
}

/** One row in the History list. */
export interface RunListItem {
  id: string;
  createdAt: string;
  summary: RunSummary;
}

/** A full saved run fetched from History — same shape the UI renders for a live run. */
export interface SavedRun extends GenerateResponse {
  id: string;
  createdAt: string;
  request: GenerateRequest;
}
