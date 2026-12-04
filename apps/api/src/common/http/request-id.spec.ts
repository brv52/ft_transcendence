import type { IncomingMessage, ServerResponse } from 'node:http';
import { genRequestId } from './request-id';

const call = (header?: string | string[]) => {
  const res = { setHeader: jest.fn() };
  const id = genRequestId(
    { headers: { 'x-request-id': header } } as unknown as IncomingMessage,
    res as unknown as ServerResponse,
  );
  return { id, res };
};

describe('genRequestId', () => {
  it('reuses a sane incoming id and echoes it', () => {
    const { id, res } = call('0123456789abcdef0123456789abcdef');
    expect(id).toBe('0123456789abcdef0123456789abcdef');
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', id);
  });

  it('takes the first value of a repeated header', () => {
    expect(call(['abcdefgh-1', 'zzzzzzzz-2']).id).toBe('abcdefgh-1');
  });

  it.each([
    undefined,
    '',
    'short',
    'has spaces in it',
    'x'.repeat(129),
    'inject\r\nheader',
    '<script>xx</script>',
  ])('generates a uuid for %p', (h) => {
    expect(call(h as string | undefined).id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
