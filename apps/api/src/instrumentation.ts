/**
 * OpenTelemetry tracing bootstrap for Langfuse.
 *
 * Imported first in index.ts so the tracer provider is registered before any
 * spans are created. Tracing is best-effort: if Langfuse creds are absent we
 * skip setup entirely and span helpers become no-ops.
 */
import { NodeSDK } from "@opentelemetry/sdk-node";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { config } from "./config.js";
import { logger } from "./logger.js";

export let langfuseSpanProcessor: LangfuseSpanProcessor | undefined;

if (config.langfuse.enabled) {
  try {
    langfuseSpanProcessor = new LangfuseSpanProcessor({ exportMode: "immediate" });
    const sdk = new NodeSDK({ spanProcessors: [langfuseSpanProcessor] });
    sdk.start();
    logger.info("[langfuse] tracing enabled");
  } catch (err) {
    logger.warn({ err }, "[langfuse] tracing setup failed; continuing without traces");
    langfuseSpanProcessor = undefined;
  }
} else {
  logger.info("[langfuse] no credentials — tracing disabled");
}

export async function flushTraces(): Promise<void> {
  try {
    await langfuseSpanProcessor?.forceFlush();
  } catch {
    /* never let flushing break a response */
  }
}
