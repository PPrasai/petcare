// @vitest-environment jsdom
import { ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';
import { SamplingDecision } from '@opentelemetry/sdk-trace';
import type { SpanExporter } from '@opentelemetry/sdk-trace';
import {
  alwaysSampleDiagnostics,
  flushTelemetry,
  gateExporter,
  recordEvent,
  startBrowserTelemetry,
  traceContextPropagator,
} from './telemetry';

const TRACE = '0af7651916cd43dd8448eb211c80319c';
const SPAN = 'b7ad6b7169203331';

describe('traceContextPropagator', () => {
  it('writes a W3C traceparent for the active span', () => {
    const ctx = trace.setSpanContext(ROOT_CONTEXT, {
      traceId: TRACE,
      spanId: SPAN,
      traceFlags: 1,
    });
    const carrier: Record<string, string> = {};
    traceContextPropagator.inject(ctx, carrier, {
      set: (c: Record<string, string>, key, value) => void (c[key] = value),
    });
    expect(carrier).toEqual({ traceparent: `00-${TRACE}-${SPAN}-01` });
  });

  it('writes nothing without an active span', () => {
    const carrier: Record<string, string> = {};
    traceContextPropagator.inject(ROOT_CONTEXT, carrier, {
      set: (c: Record<string, string>, key, value) => void (c[key] = value),
    });
    expect(carrier).toEqual({});
  });

  it('reads a traceparent back and ignores a malformed one', () => {
    const getter = {
      get: (c: Record<string, string>, key: string) => c[key],
      keys: (c: Record<string, string>) => Object.keys(c),
    };
    const ctx = traceContextPropagator.extract(
      ROOT_CONTEXT,
      { traceparent: `00-${TRACE}-${SPAN}-01` },
      getter,
    );
    expect(trace.getSpanContext(ctx)).toMatchObject({
      traceId: TRACE,
      spanId: SPAN,
      isRemote: true,
    });
    const bad = traceContextPropagator.extract(ROOT_CONTEXT, { traceparent: 'nonsense' }, getter);
    expect(trace.getSpanContext(bad)).toBeUndefined();
  });
});

describe('gateExporter', () => {
  const inner = () => ({
    export: vi.fn(),
    shutdown: vi.fn(async () => undefined),
    forceFlush: vi.fn(async () => undefined),
  });

  it('exports normally', () => {
    const exporter = inner();
    const done = vi.fn();
    gateExporter(exporter, () => false).export([], done);
    expect(exporter.export).toHaveBeenCalledWith([], done);
  });

  it('drops batches while blocked, as a success, without touching the network', () => {
    const exporter = inner();
    const done = vi.fn();
    gateExporter(exporter, () => true).export([], done);
    expect(exporter.export).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith({ code: 0 });
  });
});

describe('alwaysSampleDiagnostics', () => {
  const never = {
    shouldSample: () => ({ decision: SamplingDecision.NOT_RECORD }),
    toString: () => 'never',
  };
  const sample = (name: string) =>
    alwaysSampleDiagnostics(never).shouldSample(ROOT_CONTEXT, TRACE, name, 0, {}, []).decision;

  it('always samples pwa.*, boot.* and the error spans, at ratio 0 too', () => {
    for (const name of [
      'pwa.update.offered',
      'boot.reload_recovered',
      'uncaught-error',
      'unhandled-rejection',
    ]) {
      expect(sample(name)).toBe(SamplingDecision.RECORD_AND_SAMPLED);
    }
  });

  it('leaves everything else to the ratio', () => {
    for (const name of ['documentLoad', 'HTTP GET', 'pwa', 'xpwa.update', 'uncaught-errors']) {
      expect(sample(name)).toBe(SamplingDecision.NOT_RECORD);
    }
  });
});

describe('recordEvent and flushTelemetry', () => {
  const collecting = () => {
    const names: string[] = [];
    const exporter: SpanExporter = {
      export: (spans, done) => {
        for (const span of spans) names.push(span.name);
        done({ code: 0 });
      },
      shutdown: async () => undefined,
      forceFlush: async () => undefined,
    };
    return { names, exporter };
  };

  it('exports pwa.* spans at sample ratio 0, replays events recorded before start, and respects the demo block', async () => {
    recordEvent('pwa.update.offered', { found_by: 'waiting_event' });
    const { names, exporter } = collecting();
    let demo = false;
    const stop = startBrowserTelemetry({ sampleRatio: 0, isDemo: () => demo, exporter });
    recordEvent('boot.reload_recovered');
    await flushTelemetry(1000);
    expect(names).toEqual(['pwa.update.offered', 'boot.reload_recovered']);

    demo = true;
    recordEvent('pwa.update.apply', { waiting_found: true });
    await flushTelemetry(1000);
    expect(names).toHaveLength(2);
    await stop();
  });

  it('flushTelemetry returns within its cap when the exporter hangs, and does nothing when stopped', async () => {
    vi.useFakeTimers();
    const hang: SpanExporter = {
      export: () => undefined,
      shutdown: async () => undefined,
      forceFlush: () => new Promise(() => undefined),
    };
    const stop = startBrowserTelemetry({ sampleRatio: 0, isDemo: () => false, exporter: hang });
    recordEvent('pwa.update.timeout');
    const done = vi.fn();
    void flushTelemetry(1000).then(done);
    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
    void stop();
    await expect(flushTelemetry(10)).resolves.toBeUndefined();
  });
});
