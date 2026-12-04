import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILE_RULES } from '@flaghub/shared';
import sharp from 'sharp';
import { detectMime, isUtf8Text, validateUpload } from './file-detect';

const dir = mkdtempSync(join(tmpdir(), 'detect-'));
let i = 0;
const put = (buf: Buffer) => {
  const p = join(dir, `f${++i}`);
  writeFileSync(p, buf);
  return p;
};
const hex = (h: string, pad = 64) => Buffer.concat([Buffer.from(h, 'hex'), Buffer.alloc(pad)]);

const PE = hex('4d5a90000300000004000000ffff0000', 256);
const ELF = hex('7f454c460201010000000000000000000200', 64);
const PCAP = hex('d4c3b2a1020004000000000000000000ffff000001000000');
const PCAPNG = hex('0a0d0d0a1c0000004d3c2b1a01000000ffffffffffffffff1c000000');
const PDF = Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

describe('detectMime', () => {
  it('detects common formats plus ELF and pcapng', async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#f00' } })
      .png()
      .toBuffer();
    expect(await detectMime(put(png))).toBe('image/png');
    expect(await detectMime(put(PE))).toBe('application/x-msdownload');
    expect(await detectMime(put(ELF))).toBe('application/x-elf');
    expect(await detectMime(put(PCAP))).toBe('application/vnd.tcpdump.pcap');
    expect(await detectMime(put(PCAPNG))).toBe('application/x-pcapng');
    expect(await detectMime(put(PDF))).toBe('application/pdf');
    expect(await detectMime(put(Buffer.from('print(1)\n')))).toBeNull();
    expect(await detectMime(put(Buffer.alloc(0)))).toBeNull();
  });
});

describe('validateUpload', () => {
  const att = FILE_RULES.CHALLENGE_ATTACHMENT;
  const avatar = FILE_RULES.USER_AVATAR;

  it('rejects a renamed .exe disguised as .png (both kinds)', async () => {
    const p = put(PE);
    expect(await validateUpload(p, 'cute.png', PE.length, avatar)).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
    expect(await validateUpload(p, 'cute.png', PE.length, att)).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
    // a real .exe is a valid attachment, never an avatar
    expect(await validateUpload(p, 'crackme.exe', PE.length, att)).toEqual({
      ok: true,
      mime: 'application/x-msdownload',
    });
  });

  it('accepts ELF binaries without extension, pcap/pcapng, pdf', async () => {
    expect(await validateUpload(put(ELF), 'vuln', ELF.length, att)).toMatchObject({
      ok: true,
      mime: 'application/x-elf',
    });
    expect(await validateUpload(put(PCAP), 'cap.pcap', PCAP.length, att)).toMatchObject({
      ok: true,
    });
    expect(await validateUpload(put(PCAPNG), 'cap.pcapng', PCAPNG.length, att)).toMatchObject({
      ok: true,
    });
    expect(await validateUpload(put(PDF), 'doc.PDF', PDF.length, att)).toMatchObject({ ok: true });
  });

  it('accepts text by extension only when it is valid UTF-8 without NUL bytes', async () => {
    const py = Buffer.from('print("héllo")\n');
    expect(await validateUpload(put(py), 'solve.py', py.length, att)).toEqual({
      ok: true,
      mime: 'text/plain',
    });
    expect(await validateUpload(put(py), 'solve.sh', py.length, att)).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
    const bin = Buffer.from([0x41, 0x00, 0x42]);
    expect(await validateUpload(put(bin), 'notes.txt', bin.length, att)).toMatchObject({
      ok: false,
    });
    const bad = Buffer.from([0xc3, 0x28]);
    expect(await validateUpload(put(bad), 'notes.txt', bad.length, att)).toMatchObject({
      ok: false,
    });
    expect(await validateUpload(put(py), 'avatar.txt', py.length, avatar)).toMatchObject({
      ok: false,
    });
  });

  it('enforces size limits and rejects empty files', async () => {
    const p = put(PDF);
    expect(await validateUpload(p, 'a.pdf', 0, att)).toEqual({ ok: false, reason: 'EMPTY' });
    expect(await validateUpload(p, 'a.pdf', att.maxBytes + 1, att)).toEqual({
      ok: false,
      reason: 'TOO_LARGE',
    });
  });

  it('rejects a detected type that is outside the allow-list (pdf avatar)', async () => {
    expect(await validateUpload(put(PDF), 'me.pdf', PDF.length, avatar)).toEqual({
      ok: false,
      reason: 'TYPE_NOT_ALLOWED',
    });
  });
});

describe('isUtf8Text', () => {
  it('validates UTF-8 strictly', () => {
    expect(isUtf8Text(Buffer.from('ok ✓'))).toBe(true);
    expect(isUtf8Text(Buffer.from([0xff]))).toBe(false);
  });
});
