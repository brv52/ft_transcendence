import { open } from 'node:fs/promises';
import { fileExtension, type FileRule } from '@flaghub/shared';
import * as FileType from 'file-type';

/** Extensions accepted for each detected MIME type (detected type and name must agree). */
export const EXTENSIONS_FOR_MIME: Record<string, readonly string[]> = {
  'application/zip': ['zip'],
  'application/gzip': ['gz', 'tgz'],
  'application/x-tar': ['tar'],
  'application/vnd.tcpdump.pcap': ['pcap', 'cap'],
  'application/x-pcapng': ['pcapng'],
  'application/x-elf': ['', 'elf', 'bin', 'out', 'so'],
  'application/x-msdownload': ['exe', 'dll'],
  'application/pdf': ['pdf'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
};

async function head(path: string, bytes: number): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Magic-byte detection: file-type plus formats it misses (ELF, pcapng). */
export async function detectMime(path: string): Promise<string | null> {
  const detected = await FileType.fromFile(path);
  if (detected) return detected.mime;
  const h = await head(path, 8);
  if (h.length >= 4 && h.readUInt32BE(0) === 0x7f454c46) return 'application/x-elf';
  if (h.length >= 4 && h.readUInt32BE(0) === 0x0a0d0d0a) return 'application/x-pcapng';
  return null;
}

/** Text files have no magic bytes: accept valid UTF-8 without NUL bytes. */
export function isUtf8Text(buf: Buffer): boolean {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

export type DetectResult =
  { ok: true; mime: string } | { ok: false; reason: 'EMPTY' | 'TOO_LARGE' | 'TYPE_NOT_ALLOWED' };

/**
 * Server-side validation (§12.6): size, magic bytes against the allow-list, extension consistent
 * with the detected type (a renamed .exe is rejected), text by extension + UTF-8 check.
 */
export async function validateUpload(
  path: string,
  originalName: string,
  size: number,
  rule: FileRule,
): Promise<DetectResult> {
  if (size <= 0) return { ok: false, reason: 'EMPTY' };
  if (size > rule.maxBytes) return { ok: false, reason: 'TOO_LARGE' };
  const ext = fileExtension(originalName);
  const mime = await detectMime(path);
  if (mime) {
    if (!rule.mimes.includes(mime)) return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
    if (!(EXTENSIONS_FOR_MIME[mime] ?? []).includes(ext))
      return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
    return { ok: true, mime };
  }
  if (rule.textExtensions.includes(ext) && rule.mimes.includes('text/plain')) {
    const { readFile } = await import('node:fs/promises');
    if (isUtf8Text(await readFile(path))) return { ok: true, mime: 'text/plain' };
  }
  return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
}
