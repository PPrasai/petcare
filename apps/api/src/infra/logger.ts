import { trace } from '@opentelemetry/api';
import { pino } from 'pino';
import type { DestinationStream, Logger } from 'pino';

export type { Logger };

/**
 * Paths whose values are never written to logs (AS section 6).
 * Request bodies are never logged at all; `body` is listed as a second line of defence.
 */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'headers.cookie',
  'headers.authorization',
  '*.password',
  '*.token',
  '*.secret',
  '*.newPassword',
  '*.currentPassword',
  'password',
  'token',
  'secret',
  'body',
  '*.body',
];

/**
 * pino JSON logger with trace_id and span_id from the active span.
 * With `otlpLogs` (and no explicit destination) every line also goes to the collector, and so to
 * Loki, through pino-opentelemetry-transport in a worker thread. Redaction runs before the line
 * is serialised, so both outputs are redacted. The endpoint and service name come from the
 * OTEL_* variables that `startTelemetry` sets. A down collector drops lines; stdout is unaffected.
 */
export function createLogger(
  level: string,
  destination?: DestinationStream,
  otlpLogs = false,
): Logger {
  const stream =
    destination ??
    (otlpLogs
      ? pino.multistream([
          { stream: process.stdout, level: 'trace' },
          { stream: pino.transport({ target: 'pino-opentelemetry-transport' }), level: 'trace' },
        ])
      : undefined);
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      mixin() {
        const ctx = trace.getActiveSpan()?.spanContext();
        return ctx ? { trace_id: ctx.traceId, span_id: ctx.spanId } : {};
      },
    },
    stream,
  );
}
