import { FileInterceptor } from '@nestjs/platform-express';
import { FILE_RULES, type FileKind } from '@flaghub/shared';

/**
 * Single-file multipart upload (`file` field). Storage (temp dir under UPLOADS_DIR) comes from
 * MulterModule in FilesModule; multer enforces the per-kind size limit while streaming (413).
 */
export function UploadFile(kind: FileKind) {
  return FileInterceptor('file', {
    limits: { fileSize: FILE_RULES[kind].maxBytes, files: 1, fields: 5, parts: 6 },
  });
}
