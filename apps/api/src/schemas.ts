import { z } from "zod";

/* ----------------------------- Request ----------------------------- */

export const generateRequestSchema = z.object({
  // Optional here because content may be supplied as a file attachment instead
  // of typed text — the /api/generate route enforces "text OR a content file".
  content: z.string().optional().default(""),
  userGoal: z.string().min(1, "userGoal is required"),
  audienceQuestions: z.string().min(1, "audienceQuestions is required"),
  historicalData: z.string().optional().default(""),
  additionalInstructions: z.string().optional().default(""),
});

export type GenerateRequest = z.infer<typeof generateRequestSchema>;

export const loginRequestSchema = z.object({
  password: z.string().min(1, "password is required"),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

/* ----------------------------- Result shapes ----------------------------- */

export const researchSummarySchema = z.object({
  similarCases: z.array(z.string()).default([]),
  audienceSegments: z.array(z.string()).default([]),
  publicConcerns: z.array(z.string()).default([]),
  publicMotivations: z.array(z.string()).default([]),
  platformInsights: z.array(z.string()).default([]),
  trendContext: z.array(z.string()).default([]),
  trustFactors: z.array(z.string()).default([]),
});

export type ResearchSummary = z.infer<typeof researchSummarySchema>;

export const personaArchetypeSchema = z.object({
  name: z.string().default(""),
  whyRelevant: z.string().default(""),
  audienceRole: z.string().default(""),
});

export const questionsSchema = z.object({
  basedOnUserGoal: z.array(z.string()).default([]),
  crossQuestions: z.array(z.string()).default([]),
  improvementQuestions: z.array(z.string()).default([]),
});

export const confidenceSchema = z.object({
  level: z.string().default("medium"),
  why: z.string().default(""),
});

export const personaSchema = z.object({
  id: z.string().default(""),
  name: z.string().default(""),
  archetype: z.string().default(""),
  identity: z
    .object({
      ageRange: z.array(z.number()).default([]),
      location: z.string().default(""),
      role: z.string().default(""),
      lifeStage: z.string().default(""),
    })
    .default({ ageRange: [], location: "", role: "", lifeStage: "" }),
  bio: z.string().default(""),
  mindset: z
    .object({
      traits: z.array(z.string()).default([]),
      beliefs: z.array(z.string()).default([]),
      values: z.array(z.string()).default([]),
      goals: z.array(z.string()).default([]),
    })
    .default({ traits: [], beliefs: [], values: [], goals: [] }),
  behavior: z
    .object({
      channels: z.array(z.string()).default([]),
      habits: z.array(z.string()).default([]),
      knowledgeLevel: z.string().default(""),
    })
    .default({ channels: [], habits: [], knowledgeLevel: "" }),
  needs: z.array(z.string()).default([]),
  painPoints: z.array(z.string()).default([]),
});

export type Persona = z.infer<typeof personaSchema>;

/** Phase 1 (foundation) output: everything except personas. */
export const foundationSchema = z.object({
  researchSummary: researchSummarySchema,
  personaArchetypes: z.array(personaArchetypeSchema).default([]),
  questionsToAskPersonas: questionsSchema,
  confidence: confidenceSchema,
});

export type Foundation = z.infer<typeof foundationSchema>;

/** Phase 2 (batch) output: a list of personas. */
export const personaBatchSchema = z.object({
  personas: z.array(personaSchema).default([]),
});

export const personaResultSchema = foundationSchema.extend({
  personas: z.array(personaSchema),
});

export type PersonaResult = z.infer<typeof personaResultSchema>;

/* ----------------------------- Simulation ----------------------------- */
/* Step 3: each persona "reacts" to the content and answers the questions, via
   gpt-5.5-mini on OpenAI. Request carries the content the persona saw, the personas
   themselves, and the questions to ask them (output of /api/generate). */

export const simulateRequestSchema = z.object({
  content: z.string().min(1, "content is required"),
  personas: z.array(personaSchema).min(1, "at least one persona is required"),
  questions: questionsSchema,
});

export type SimulateRequest = z.infer<typeof simulateRequestSchema>;

export const simulationAnswerItemSchema = z.object({
  question: z.string().default(""),
  answer: z.string().default(""),
});

/** What the model returns per persona (before we attach persona id/name). */
export const simulationModelOutputSchema = z.object({
  answers: z.array(simulationAnswerItemSchema).default([]),
  overallReaction: z.string().default(""),
  sentiment: z.string().default("mixed"),
});

export type SimulationModelOutput = z.infer<typeof simulationModelOutputSchema>;

export const simulationResponseSchema = z.object({
  personaId: z.string().default(""),
  personaName: z.string().default(""),
  answers: z.array(simulationAnswerItemSchema).default([]),
  overallReaction: z.string().default(""),
  sentiment: z.string().default("mixed"),
  /** Set when the call failed; the entry is still returned so one bad call
      doesn't drop the whole batch. */
  error: z.string().optional(),
});

export type SimulationResponse = z.infer<typeof simulationResponseSchema>;

export const simulateResultSchema = z.object({
  responses: z.array(simulationResponseSchema).default([]),
});

export type SimulateResult = z.infer<typeof simulateResultSchema>;

/* ----------------------------- Report ----------------------------- */
/* Step 4: Sonnet 4.6 reads all 50 simulation reactions plus the original user
   inputs and produces a decision-ready report — an overall goal-achievement
   score, strengths ("what you can achieve"), and prioritized improvements. The
   sentiment breakdown is computed deterministically in code (not by the model)
   and merged into the result. */

export const sentimentBreakdownSchema = z.object({
  positive: z.number().default(0),
  neutral: z.number().default(0),
  negative: z.number().default(0),
  mixed: z.number().default(0),
  positivePct: z.number().default(0),
  neutralPct: z.number().default(0),
  negativePct: z.number().default(0),
  mixedPct: z.number().default(0),
});

export type SentimentBreakdown = z.infer<typeof sentimentBreakdownSchema>;

export const reportStrengthSchema = z.object({
  title: z.string().default(""),
  detail: z.string().default(""),
  /** Sonnet's estimate of the share of personas (0–100) that reflected this. */
  supportPct: z.number().default(0),
});

export const reportImprovementSchema = z.object({
  title: z.string().default(""),
  detail: z.string().default(""),
  priority: z.string().default("medium"),
  expectedImpact: z.string().default(""),
});

/** What the model returns via the submit_report tool (no sentiment breakdown —
    that is computed in code and merged in). */
export const reportModelOutputSchema = z.object({
  goalAchievementScore: z.number().default(0),
  headline: z.string().default(""),
  scoreRationale: z.string().default(""),
  strengths: z.array(reportStrengthSchema).default([]),
  improvements: z.array(reportImprovementSchema).default([]),
  keyFindings: z.array(z.string()).default([]),
});

export type ReportModelOutput = z.infer<typeof reportModelOutputSchema>;

export const reportResultSchema = reportModelOutputSchema.extend({
  sentimentBreakdown: sentimentBreakdownSchema,
});

export type ReportResult = z.infer<typeof reportResultSchema>;

/* -------- JSON Schema for Anthropic structured outputs (persona batch) -------- */
/* output_config.format requires additionalProperties:false on every object and
   does not enforce array length constraints — counts are validated in code. */

const strArray = { type: "array", items: { type: "string" } };

/* Phase 1 (foundation) JSON Schema — mirrors foundationSchema. Used so the
   research synthesis returns guaranteed-valid JSON instead of brittle
   JSON-by-instruction that truncates into unparseable output. */
export const foundationJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    researchSummary: {
      type: "object",
      additionalProperties: false,
      properties: {
        similarCases: strArray,
        audienceSegments: strArray,
        publicConcerns: strArray,
        publicMotivations: strArray,
        platformInsights: strArray,
        trendContext: strArray,
        trustFactors: strArray,
      },
      required: [
        "similarCases",
        "audienceSegments",
        "publicConcerns",
        "publicMotivations",
        "platformInsights",
        "trendContext",
        "trustFactors",
      ],
    },
    personaArchetypes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          whyRelevant: { type: "string" },
          audienceRole: { type: "string" },
        },
        required: ["name", "whyRelevant", "audienceRole"],
      },
    },
    questionsToAskPersonas: {
      type: "object",
      additionalProperties: false,
      properties: {
        basedOnUserGoal: strArray,
        crossQuestions: strArray,
        improvementQuestions: strArray,
      },
      required: ["basedOnUserGoal", "crossQuestions", "improvementQuestions"],
    },
    confidence: {
      type: "object",
      additionalProperties: false,
      properties: {
        level: { type: "string" },
        why: { type: "string" },
      },
      required: ["level", "why"],
    },
  },
  required: [
    "researchSummary",
    "personaArchetypes",
    "questionsToAskPersonas",
    "confidence",
  ],
} as const;

export const personaBatchJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    personas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          archetype: { type: "string" },
          identity: {
            type: "object",
            additionalProperties: false,
            properties: {
              ageRange: { type: "array", items: { type: "integer" } },
              location: { type: "string" },
              role: { type: "string" },
              lifeStage: { type: "string" },
            },
            required: ["ageRange", "location", "role", "lifeStage"],
          },
          bio: { type: "string" },
          mindset: {
            type: "object",
            additionalProperties: false,
            properties: {
              traits: strArray,
              beliefs: strArray,
              values: strArray,
              goals: strArray,
            },
            required: ["traits", "beliefs", "values", "goals"],
          },
          behavior: {
            type: "object",
            additionalProperties: false,
            properties: {
              channels: strArray,
              habits: strArray,
              knowledgeLevel: { type: "string" },
            },
            required: ["channels", "habits", "knowledgeLevel"],
          },
          needs: strArray,
          painPoints: strArray,
        },
        required: [
          "name",
          "archetype",
          "identity",
          "bio",
          "mindset",
          "behavior",
          "needs",
          "painPoints",
        ],
      },
    },
  },
  required: ["personas"],
} as const;

/* -------- JSON Schema for the report (submit_report tool) -------- */
/* Mirrors reportModelOutputSchema. additionalProperties:false on every object.
   The output format is pinned at the schema level: `priority` is an enum the
   model must pick from, scores carry their 0–100 range in their descriptions,
   and every field is described so the model fills the right shape. (Strict tool
   schemas don't enforce numeric min/max or array length, so those stay as code
   validation in report.ts.) The sentiment breakdown is NOT here — it is
   computed deterministically in code and merged into the result. */
export const reportJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    goalAchievementScore: {
      type: "integer",
      description:
        "Overall 0–100 score for how well the content achieves the creator's goal " +
        "across the full audience. 80+ only when it clearly drives the goal for most " +
        "personas; mid-range when reactions are mixed/hesitant; low when most disengage.",
    },
    headline: {
      type: "string",
      description: "One punchy sentence summarizing the verdict.",
    },
    scoreRationale: {
      type: "string",
      description: "1–3 sentences explaining the score, grounded in the reactions.",
    },
    strengths: {
      type: "array",
      description: "What the content is achieving with this audience.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string", description: "Short label for the strength." },
          detail: {
            type: "string",
            description: "What is working and why, grounded in the reactions.",
          },
          supportPct: {
            type: "integer",
            description:
              "0–100: estimated share of personas whose reactions reflected this strength.",
          },
        },
        required: ["title", "detail", "supportPct"],
      },
    },
    improvements: {
      type: "array",
      description:
        "Concrete changes that would raise the score, ordered highest-impact first.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string", description: "Short label for the change." },
          detail: {
            type: "string",
            description: "The specific change the reactions call for.",
          },
          priority: {
            type: "string",
            enum: ["high", "medium", "low"],
            description: "Expected-impact priority of this change.",
          },
          expectedImpact: {
            type: "string",
            description: "Short phrase describing the expected impact if applied.",
          },
        },
        required: ["title", "detail", "priority", "expectedImpact"],
      },
    },
    keyFindings: {
      type: "array",
      items: { type: "string" },
      description: "3–6 crisp, non-obvious takeaways an executive should know.",
    },
  },
  required: [
    "goalAchievementScore",
    "headline",
    "scoreRationale",
    "strengths",
    "improvements",
    "keyFindings",
  ],
} as const;
