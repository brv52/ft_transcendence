import type { FileKind } from './enums';

export interface FileRule {
  /** Max size in bytes. */
  maxBytes: number;
  /** Allowed MIME types detected from magic bytes (or text-by-extension, see `textExtensions`). */
  mimes: readonly string[];
  /** Extensions accepted without magic bytes, validated as UTF-8 text instead. */
  textExtensions: readonly string[];
}

const MB = 1024 * 1024;

const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** Upload rules per file kind (§12.6). */
export const FILE_RULES: Record<FileKind, FileRule> = {
  USER_AVATAR: { maxBytes: 2 * MB, mimes: IMAGE_MIMES, textExtensions: [] },
  TEAM_AVATAR: { maxBytes: 2 * MB, mimes: IMAGE_MIMES, textExtensions: [] },
  CHALLENGE_ATTACHMENT: {
    maxBytes: 50 * MB,
    mimes: [
      'application/zip',
      'application/gzip',
      'application/x-tar',
      'application/vnd.tcpdump.pcap',
      'application/x-pcapng',
      'application/x-elf',
      'application/x-msdownload',
      'application/pdf',
      'image/png',
      'image/jpeg',
      'text/plain',
    ],
    textExtensions: ['txt', 'py', 'c', 'h', 'md'],
  },
};

/** MIME types that may be served `inline` for preview; everything else is `attachment`. */
export const INLINE_MIMES: readonly string[] = [...IMAGE_MIMES, 'text/plain'];

export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

/**
 * Cheap pre-flight check usable on the client before upload. The server repeats it and adds
 * magic-byte detection, so this is a UX helper, not a security boundary.
 */
export function preflightFile(
  kind: FileKind,
  file: { name: string; size: number; type?: string },
): { ok: true } | { ok: false; reason: 'EMPTY' | 'TOO_LARGE' | 'TYPE_NOT_ALLOWED' } {
  const rule = FILE_RULES[kind];
  if (file.size <= 0) return { ok: false, reason: 'EMPTY' };
  if (file.size > rule.maxBytes) return { ok: false, reason: 'TOO_LARGE' };
  const ext = fileExtension(file.name);
  if (rule.textExtensions.includes(ext)) return { ok: true };
  if (file.type && rule.mimes.includes(file.type)) return { ok: true };
  return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
}

/** Strip path components and control/special characters; used only for Content-Disposition. */
export function sanitizeFilename(name: string, fallback = 'file'): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 255);
  return base.length > 0 ? base : fallback;
}
