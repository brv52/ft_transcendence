import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { TempUploadCleanup, UploadFile } from './upload.interceptor';

describe('TempUploadCleanup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fh-upload-'));
  const ctxWith = (file?: { path?: string }) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ file }) }) }) as unknown as ExecutionContext;
  const tempFile = (name: string) => {
    const path = join(dir, name);
    writeFileSync(path, 'x');
    return path;
  };
  const handler = (result: ReturnType<CallHandler['handle']>): CallHandler => ({
    handle: () => result,
  });
  const interceptor = new TempUploadCleanup();

  it('removes the temp file once the handler succeeds and passes the value through', async () => {
    const path = tempFile('ok');
    const out = interceptor.intercept(ctxWith({ path }), handler(of({ id: 1 })));
    await expect(firstValueFrom(out)).resolves.toEqual({ id: 1 });
    expect(existsSync(path)).toBe(false);
  });

  it('removes the temp file when the handler refuses the upload and rethrows the same error', async () => {
    const path = tempFile('refused');
    const err = new Error('not the author');
    const out = interceptor.intercept(ctxWith({ path }), handler(throwError(() => err)));
    await expect(firstValueFrom(out)).rejects.toBe(err);
    expect(existsSync(path)).toBe(false);
  });

  it('is a no-op without a file, or when the file was already consumed', async () => {
    await expect(firstValueFrom(interceptor.intercept(ctxWith(), handler(of(1))))).resolves.toBe(1);
    const gone = join(dir, 'already-moved');
    await expect(
      firstValueFrom(interceptor.intercept(ctxWith({ path: gone }), handler(of(2)))),
    ).resolves.toBe(2);
  });

  it('UploadFile pairs multer with the cleanup interceptor', () => {
    class Probe {
      @UploadFile('USER_AVATAR')
      handler(): void {}
    }
    const interceptors = Reflect.getMetadata(
      '__interceptors__',
      Object.getOwnPropertyDescriptor(Probe.prototype, 'handler')!.value as object,
    ) as unknown[];
    expect(interceptors).toHaveLength(2);
    expect(interceptors[1]).toBe(TempUploadCleanup);
  });
});
