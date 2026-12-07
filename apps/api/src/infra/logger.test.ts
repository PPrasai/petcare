import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger';

describe('createLogger', () => {
  it('redacts secrets and bodies on the destination stream', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const log = createLogger('info', stream);
    log.info({ req: { headers: { cookie: 'a=b' } }, body: { x: 1 }, user: { token: 't' } }, 'hi');
    const out = lines.join('');
    expect(out).not.toContain('a=b');
    expect(out).not.toContain('"x":1');
    expect(out).not.toContain('"t"');
    expect(out).toContain('[redacted]');
  });

  it('keeps the explicit destination even when OTLP logs are requested (tests)', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    createLogger('info', stream, true).info('hello');
    expect(lines.join('')).toContain('hello');
  });
});
