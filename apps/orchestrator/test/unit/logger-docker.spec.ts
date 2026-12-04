import { Writable } from 'node:stream';
import { createLogger, vaultLogger } from '../../src/logger';

describe('logger', () => {
  it('redacts job env (flags) and passwords', () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) });
    const logger = createLogger('info', sink);
    logger.info({ data: { env: { FLAG: 'FLAG{leak}' } }, password: 'pw' }, 'job');
    logger.info({ job: { data: { env: { FLAG: 'FLAG{leak2}' } } } }, 'job2');
    const out = lines.join('');
    expect(out).toContain('[redacted]');
    expect(out).not.toMatch(/FLAG\{leak2?\}|"pw"/);
    expect(JSON.parse(lines[0]!)).toMatchObject({ service: 'orchestrator', msg: 'job' });
    const base = createLogger('silent');
    const v = vaultLogger(base);
    expect(() => (v.log('a'), v.warn('b'), v.error('c'))).not.toThrow();
  });
});
