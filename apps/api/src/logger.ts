import pino from "pino";

/**
 * Shared structured logger (Perssonify logging contract — see logging.md).
 *
 * Emits single-line JSON in deployed envs with the required fields:
 *   - `level`   lowercase string (info/warn/error/…)
 *   - `time`    ISO-8601 UTC with ms
 *   - `message` the log message
 * Errors must be passed as an `err` field: `logger.error({ err }, "msg")`.
 * The log pipeline adds app/tier/env/instance_id/az — never emit those here.
 *
 * In local dev (NODE_ENV !== production) we pretty-print for humans; the
 * deployed image runs with NODE_ENV=production and emits raw JSON.
 */
const isProd = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  messageKey: "message",
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  serializers: { err: pino.stdSerializers.err },
  ...(isProd
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "SYS:standard",
            messageKey: "message",
          },
        },
      }),
});
