import { context, propagation, trace } from '@opentelemetry/api';
import type { Context, TextMapGetter, TextMapPropagator, TextMapSetter } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { DocumentLoadInstrumentation } from '@opentelemetry/instrumentation-document-load';
import { FetchInstrumentation } from '@opentelemetry/instrumentation-fetch';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  SamplingDecision,
  StackContextManager,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import type { Sampler, SamplingResult, SpanExporter } from '@opentelemetry/sdk-trace';

/** Where the API relays browser traces to the collector (CON-petcare-001 tag `telemetry`). */
export const TRACE_RELAY_PATH = '/api/telemetry/v1/traces';

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/** W3C Trace Context for `traceparent` only (no baggage, no tracestate). */
export const traceContextPropagator: TextMapPropagator = {
  inject(ctx: Context, carrier: unknown, setter: TextMapSetter) {
    const span = trace.getSpan(ctx)?.spanContext();
    if (!span || !trace.isSpanContextValid(span)) return;
    const flags = (span.traceFlags & 1).toString(16).padStart(2, '0');
    setter.set(carrier, 'traceparent', `00-${span.traceId}-${span.spanId}-${flags}`);
  },
  extract(ctx: Context, carrier: unknown, getter: TextMapGetter) {
    const header = getter.get(carrier, 'traceparent');
    const match = TRACEPARENT.exec(Array.isArray(header) ? (header[0] ?? '') : (header ?? ''));
    if (!match) return ctx;
    return trace.setSpanContext(ctx, {
      traceId: match[1] as string,
      spanId: match[2] as string,
      traceFlags: parseInt(match[3] as string, 16),
      isRemote: true,
    });
  },
  fields: () => ['traceparent'],
};

/** Spans that are always exported, whatever the sample ratio: update-flow and boot events, and errors. */
const ALWAYS_SAMPLED = /^(pwa\.|boot\.|uncaught-error$|unhandled-rejection$)/;

/**
 * Samples the diagnostic spans (`pwa.*`, `boot.*`, the error spans) always, and everything else by
 * `inner`. Page-load and fetch spans stay at the ratio; the events that explain a stuck update do not.
 */
export function alwaysSampleDiagnostics(inner: Sampler): Sampler {
  return {
    shouldSample(ctx, traceId, name, kind, attributes, links): SamplingResult {
      if (ALWAYS_SAMPLED.test(name)) return { decision: SamplingDecision.RECORD_AND_SAMPLED };
      return inner.shouldSample(ctx, traceId, name, kind, attributes, links);
    },
    toString: () => `AlwaysSampleDiagnostics{${inner.toString()}}`,
  };
}

export type EventAttributes = Record<string, string | number | boolean>;
interface PendingEvent {
  name: string;
  attributes: EventAttributes;
  start: number;
  end: number;
}
const MAX_PENDING = 50;
/** Events recorded before `startBrowserTelemetry` ran; replayed when it starts. */
let pending: PendingEvent[] = [];
let activeProvider: TracerProvider | undefined;

/**
 * Records one finished span, `name` with `attributes`. Before telemetry starts the event waits (at
 * most 50) and is replayed with its own timestamps; if telemetry never starts it is simply dropped.
 * `startTime` (epoch ms) makes the span cover a period, e.g. from a tap to its result.
 */
export function recordEvent(
  name: string,
  attributes: EventAttributes = {},
  startTime?: number,
): void {
  const end = Date.now();
  const start = startTime ?? end;
  if (!activeProvider) {
    if (pending.length < MAX_PENDING) pending.push({ name, attributes, start, end });
    return;
  }
  emit(activeProvider, { name, attributes, start, end });
}

function emit(provider: TracerProvider, event: PendingEvent): void {
  const span = provider
    .getTracer('petcare-web')
    .startSpan(event.name, { startTime: event.start, attributes: event.attributes });
  span.end(event.end);
}

/**
 * Sends what is queued now, waiting at most `capMs`. Call it right before `location.reload()`,
 * which would otherwise drop the batch (the batch processor waits 5 s). Never rejects.
 */
export async function flushTelemetry(capMs = 1000): Promise<void> {
  const provider = activeProvider;
  if (!provider) return;
  await Promise.race([
    provider.forceFlush().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, capMs)),
  ]);
}

/** Drops batches while `blocked()` is true, so the demo (QA-03) never reaches the network. */
export function gateExporter(inner: SpanExporter, blocked: () => boolean): SpanExporter {
  return {
    export(spans, done) {
      if (blocked()) done({ code: 0 });
      else inner.export(spans, done);
    },
    shutdown: () => inner.shutdown(),
    forceFlush: () => inner.forceFlush?.() ?? Promise.resolve(),
  };
}

export interface BrowserTelemetryOptions {
  /** 0 to 1; the share of page loads that are traced. */
  sampleRatio: number;
  /** True while the on-device demo is open. */
  isDemo: () => boolean;
  /** Test seam: replaces the OTLP exporter. */
  exporter?: SpanExporter;
}

/**
 * Starts browser tracing (CAP-18): page load and fetch spans, a `traceparent` on same-origin
 * requests, uncaught errors as spans, and the `pwa.*` / `boot.*` events (always sampled). Batches go to the API relay, never to the collector.
 * Returns a function that flushes and stops it.
 */
export function startBrowserTelemetry(options: BrowserTelemetryOptions): () => Promise<void> {
  const exporter = gateExporter(
    options.exporter ?? new OTLPTraceExporter({ url: TRACE_RELAY_PATH }),
    options.isDemo,
  );
  const provider = new TracerProvider({
    sampler: alwaysSampleDiagnostics(
      new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(options.sampleRatio) }),
    ),
    spanProcessors: [new BatchSpanProcessor({ exporter, scheduledDelayMillis: 5000 })],
  });
  trace.setGlobalTracerProvider(provider);
  activeProvider = provider;
  for (const event of pending) emit(provider, event);
  pending = [];
  context.setGlobalContextManager(new StackContextManager().enable());
  propagation.setGlobalPropagator(traceContextPropagator);

  // Same-origin fetches get a traceparent by default; the relay itself is never traced.
  new FetchInstrumentation({ ignoreUrls: [/\/api\/telemetry\//], clearTimingResources: true });
  new DocumentLoadInstrumentation();

  const tracer = trace.getTracer('petcare-web');
  const record = (name: string, error: unknown) => {
    const span = tracer.startSpan(name);
    span.recordException(error instanceof Error ? error : String(error));
    span.setStatus({ code: 2 });
    span.end();
  };
  const onError = (event: ErrorEvent) => record('uncaught-error', event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => record('unhandled-rejection', event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return async () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    if (activeProvider === provider) activeProvider = undefined;
    await provider.shutdown();
  };
}
