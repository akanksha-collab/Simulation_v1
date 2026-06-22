# Audience Persona Research App

Turns a piece of content / product / ad + your goal into **web-researched audience analysis →
archetypes → 50 research-driven personas → questions to ask them**, shown in a clean tabbed UI.

- **Model:** Claude Sonnet 4.6 (`claude-sonnet-4-6`)
- **Research grounding:** live web search (Anthropic's server-side `web_search` tool) — not training-data recall
- **Prompt:** managed in **Langfuse** (fetched at runtime; local fallback if Langfuse is unavailable)
- **Generation:** batched + parallel — 1 web-researched foundation call, then 5 parallel calls of 10 personas

```
backend/    Node + Express + TypeScript API
frontend/   React + Vite + TypeScript UI
```

## Setup

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env        # then fill in the keys below
```

`.env` keys:

| Key | Required | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Your Anthropic API key |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | optional | Enables Langfuse prompt-management + tracing. Without them the app uses the bundled fallback prompt and skips tracing. |
| `LANGFUSE_BASE_URL` | optional | `https://cloud.langfuse.com` (EU) or `https://us.cloud.langfuse.com` (US) |
| `LANGFUSE_PROMPT_NAME` | optional | Defaults to `audience-persona-research` |
| `PORT` | optional | Defaults to `8787` |
| `PERSONA_COUNT` / `PERSONA_BATCH_SIZE` | optional | Defaults to `50` / `10` |

Optionally push the prompt into Langfuse so you can edit it in the UI:

```bash
npm run seed
```

Run it:

```bash
npm run dev      # http://localhost:8787
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173  (proxies /api -> :8787)
```

Open http://localhost:5173, fill the form (there's a **Load example** button), and Generate.
A full run does live web research + 50 personas and takes ~40–65s.

## Cost & time (per generation)

~6 model calls (1 web-researched foundation + 5 persona batches). Rough estimate at Sonnet 4.6 pricing
($3/$15 per 1M in/out) + web search (~$10/1k searches): **≈ $0.50–$1.20 per run**, **~40–65s**. The exact
numbers for each run are shown in the result toolbar (web searches, ~cost, time) and logged to Langfuse.

## API

`POST /api/generate`

```json
{ "content": "...", "userGoal": "...", "audienceQuestions": "...",
  "historicalData": "(optional)", "additionalInstructions": "(optional)" }
```

Returns `{ result, meta }` where `result` matches the persona JSON schema
(`researchSummary`, `personaArchetypes`, `personas[50]`, `questionsToAskPersonas`, `confidence`)
and `meta` has cost/usage/timing.
