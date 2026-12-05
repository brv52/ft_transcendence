import { rm } from 'node:fs/promises';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { FILE_RULES, type FileKind } from '@flaghub/shared';
import { catchError, concatMap, from, type Observable, throwError } from 'rxjs';

/**
 * Removes multer's temp file once the handler is done, whatever the outcome. `FilesService.store`
 * consumes it on the happy path; this covers every rejection that happens before `store` runs
 * (bad `:id`, not the challenge's author, unknown team), which would otherwise leave an orphan in
 * the temp dir for each refused request. The response is sent only after the file is gone.
 */
@Injectable()
export class TempUploadCleanup implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ file?: { path?: string } }>();
    const cleanup = async (): Promise<void> => {
      const path = req.file?.path;
      if (path) await rm(path, { force: true });
    };
    return next.handle().pipe(
      concatMap(async (value: unknown) => {
        await cleanup();
        return value;
      }),
      catchError((err: unknown) => from(cleanup()).pipe(concatMap(() => throwError(() => err)))),
    );
  }
}

/**
 * Single-file multipart upload (`file` field). Storage (temp dir under UPLOADS_DIR) comes from
 * MulterModule in FilesModule; multer enforces the per-kind size limit while streaming (413) and
 * deletes partial files itself. Multer runs first, so the cleanup interceptor sees `req.file`.
 */
export function UploadFile(kind: FileKind): MethodDecorator & ClassDecorator {
  return UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FILE_RULES[kind].maxBytes, files: 1, fields: 5, parts: 6 },
    }),
    TempUploadCleanup,
  );
}
