/**
 * Push the persona system prompt into Langfuse so it can be managed in the UI.
 * Run with: npm run seed
 */
import { config } from "../src/config.js";
import { langfuseClient } from "../src/langfuse.js";
import {
  FALLBACK_SYSTEM_PROMPT,
  FALLBACK_REPORT_SYSTEM_PROMPT,
} from "../src/prompt.js";

async function main() {
  const lf = langfuseClient();
  if (!lf) {
    console.error(
      "Langfuse credentials missing. Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY in .env first."
    );
    process.exit(1);
  }

  await lf.prompt.create({
    name: config.langfuse.promptName,
    type: "text",
    prompt: FALLBACK_SYSTEM_PROMPT,
    labels: ["production"],
  });
  console.log(
    `Seeded prompt "${config.langfuse.promptName}" to Langfuse (${config.langfuse.baseUrl}) with label "production".`
  );

  await lf.prompt.create({
    name: config.langfuse.reportPromptName,
    type: "text",
    prompt: FALLBACK_REPORT_SYSTEM_PROMPT,
    labels: ["production"],
  });
  console.log(
    `Seeded prompt "${config.langfuse.reportPromptName}" to Langfuse (${config.langfuse.baseUrl}) with label "production".`
  );

  await lf.flush?.();
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
