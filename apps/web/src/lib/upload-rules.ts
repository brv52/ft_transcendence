import { FILE_RULES, type FileKind, preflightFile } from '@flaghub/shared';
import { formatBytes } from './files';

/** Human-readable reason a file is rejected before upload, or null when it may be sent. */
export function preflightMessage(kind: FileKind, file: File): string | null {
  const r = preflightFile(kind, file);
  if (r.ok) return null;
  const rule = FILE_RULES[kind];
  if (r.reason === 'EMPTY') return 'This file is empty.';
  if (r.reason === 'TOO_LARGE')
    return `This file is too large (max ${formatBytes(rule.maxBytes)}).`;
  return `This file type is not allowed. Allowed: ${acceptLabel(kind)}.`;
}

export function acceptAttr(kind: FileKind): string {
  const rule = FILE_RULES[kind];
  return [...rule.mimes, ...rule.textExtensions.map((e) => `.${e}`)].join(',');
}

export function acceptLabel(kind: FileKind): string {
  const rule = FILE_RULES[kind];
  const mimes = rule.mimes.map((m) =>
    m === 'text/plain' ? 'TXT' : (m.split('/')[1] ?? m).toUpperCase().replace('JPEG', 'JPG'),
  );
  return [...new Set([...mimes, ...rule.textExtensions.map((e) => e.toUpperCase())])].join(', ');
}
